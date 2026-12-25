<?php

declare(strict_types=1);

use Apollo\Finance\Application\CreditNoteApproval;
use Apollo\Finance\Application\CreditNotes;
use Apollo\Finance\Application\CreditNoteStore;
use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\FinanceNotFound;
use Apollo\Finance\Application\InvoiceStore;
use Apollo\Finance\Domain\AccountingMonth;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\ExchangeRate;
use Apollo\Finance\Domain\InvoiceRequest;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\AuthorizedActor;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\DB;

// Credit notes over the invoices of invoices.php, whose helpers it shares. Today is 5 December 2031.

$notes = $app->make(CreditNotes::class);
$ask = static fn (string $invoice, ?array $services = null, string $reason = 'Motivo sintético'): array => $notes->request($uuid(), $invoice, $services, $reason);
$approve = static fn (array $note): array => $decide($second, $note['approval_id'], true);
$credited = static fn (string $id): string => $app->make(InvoiceStore::class)->credited(OPERATOR, [$id])[$id] ?? '0.00';
$open = static fn (string $month): array => $periods->open($uuid(), new AccountingMonth($month));
$notesState = fn (): array => [$ledgerState(), DB::table('apollo_finance_credit_requests')->count(), DB::table('apollo_finance_credit_notes')->count(), DB::table('apollo_finance_credit_note_lines')->count()];
/** What the invoice and its notes leave in receivables, in pesos and in its currency. */
$receivable = static fn (string $invoice): array => (array) DB::selectOne(<<<'SQL'
    SELECT round(sum(l.balance), 2)::text AS pesos, round(sum(l.amount_currency), 2)::text AS amount FROM apollo_finance_invoices i
        JOIN apollo_finance_entries e ON e.operator_id = i.operator_id AND i.entry_id IN (e.id, e.reverses_entry_id)
        JOIN accounts_account_move_lines l ON l.move_id = e.move_id
        JOIN apollo_finance_accounts a ON a.operator_id = i.operator_id AND a.account_id = l.account_id AND a.role = 'receivable'
        WHERE i.id = ?
    SQL, [$invoice]);

// The dollar is worth something else today.
$today = $rates->propose($uuid(), BusinessDate::on('2031-12-05'), new ExchangeRate('70'));
$rates->approve($uuid(), $today['id'], 1);

// Three lines whose pesos do not add up when each one is rounded on its own.
$costa = $agency('Agencia Costa');
$ofCosta = ['agency_id' => $costa, 'branch_id' => 'branch-a'];
$cents = array_map(fn (int $day): array => $reserve($ofCosta, ['date' => '2031-01-0'.$day, 'currency' => 'USD', 'amount' => '1.01']), [1, 2, 3]);
$three = $issue($fortnightOf($costa, 'USD'));
check($receivable($three['id']) === ['pesos' => '178.73', 'amount' => '3.03'], 'Invoice of three lines');
$noted = $uuid();
$asked = $notes->request($noted, $three['id'], [$cents[0]['service']], 'Precio equivocado');
check($asked['status'] === 'pending' && $asked['total_amount'] === '1.01' && $asked['number'] === null && $asked['voids_invoice'] === false && $asked['reason'] === 'Precio equivocado', 'Request: '.json_encode($asked));
check($notes->request($noted, $three['id'], [$cents[0]['service']], 'Precio equivocado') == $asked, 'A retry asks for nothing else');
fails(fn () => $notes->request($noted, $three['id'], null, 'Precio equivocado'), FinanceConflict::class);
$read = $notes->find($noted);
check($read['obstacles'] === [] && array_column($read['lines'], 'service_id') === [$cents[0]['service']] && $read['customer']['name'] === 'Agencia Costa'
    && $read['requested_by_name'] === 'Synthetic finance actor' && $read['invoice_number'] === $three['number'], 'What the second person reads: '.json_encode($read));
$listed = array_column($approvals->list(['status' => 'pending'], 1)['data'], null, 'id')[$asked['approval_id']];
check($listed['kind'] === 'credit_note' && $listed['subject'] === 'Nota de crédito de la factura '.$three['number'].' · USD 1.01 · Agencia Costa', 'And in the list of approvals: '.$listed['subject']);
check($credited($three['id']) === '0.00' && $invoices->pending($january1, ['agency_id' => $costa], 1)['data'] === [], 'Asking changes nothing');

// Another person, and not another membership of the same one.
foreach ([$member(OPERATOR, null, $all), $member(OPERATOR, null, $all, $uuid()), new AuthorizedActor($colleague, $uuid(), OPERATOR, null, WRITE),
    new AuthorizedActor($colleague, $uuid(), OPERATOR, 'branch-a', $all)] as $unfit) {
    fails(fn () => $decide($unfit, $asked['approval_id'], true), AccessDenied::class);
}
fails(fn () => $decide(new AuthorizedActor($colleague, $uuid(), OTHER_OPERATOR, null, $all), $asked['approval_id'], true), FinanceNotFound::class);
// Without the approval there is no note, whatever door it comes through.
$foreignEntry = $post->post($uuid(), $sale('2031-12-05', 'DOP', '1.01', 'branch-a'));
$frozen(fn () => $app->make(CreditNoteStore::class)->issue(OPERATOR, $noted, ['entry_id' => $foreignEntry['id'], 'note_date' => '2031-12-05', 'notice' => 'Aviso', 'issued_by_user_id' => $colleague, 'issued_at' => gmdate('c')]));

// Approving: numbered note, reverse entry at the rate of the invoice and the service pending again.
$approve($asked);
$issuedNote = $notes->find($noted);
$reverse = $entries->find($issuedNote['entry_id']);
check($issuedNote['status'] === 'issued' && $issuedNote['number'] === 'NCR/2031/00001' && $issuedNote['note_date'] === '2031-12-05' && $issuedNote['decided_by_name'] === 'Synthetic second person', 'Note: '.json_encode($issuedNote));
check($reverse['rate'] === '58.98765432' && $reverse['rate_id'] === $entries->find($three['entry_id'])['rate_id'] && $reverse['journal'] === 'credit_notes' && $reverse['branch_id'] === 'branch-a'
    && array_map(static fn (array $line): array => [$line['account']['role'], $line['debit'], $line['credit'], $line['amount']], $reverse['lines'])
    === [['income', '59.58', '0.00', '1.01'], ['receivable', '0.00', '59.58', '-1.01']], 'Reverse entry: '.json_encode($reverse));
check($credited($three['id']) === '1.01', 'Partially credited');
check(array_column($invoices->pending($january1, ['agency_id' => $costa], 1)['data'], 'service_id') === [$cents[0]['service']], 'Its service is pending again');
fails(fn () => $ask($three['id'], [$cents[0]['service']]), FinanceConflict::class);
fails(fn () => $ask($three['id'], [$cents[1]['service'], $uuid()]), FinanceNotFound::class);
fails(fn () => $ask($uuid()), FinanceNotFound::class);
$frozen(fn () => DB::table('apollo_finance_credit_notes')->update(['reason' => 'Otro']));
foreach (['apollo_finance_credit_requests', 'apollo_finance_credit_notes', 'apollo_finance_credit_note_lines'] as $table) {
    $frozen(fn () => DB::table($table)->update(['total_amount' => 1]));
    $frozen(fn () => DB::table($table)->delete());
}

// Two requests over the same line: the second one cannot be approved and stays pending.
$one = $ask($three['id'], [$cents[1]['service']]);
$whole = $ask($three['id']);
check($whole['voids_invoice'] === true && $whole['total_amount'] === '2.02', 'Voiding is crediting what is left');
$rival = $contend('decide', ['id' => $whole['approval_id'], 'decider' => $colleague], fn () => $approve($one), 'advisory');
check($rival === ['conflict' => true] && $notes->find($whole['id'])['status'] === 'pending' && $notes->find($whole['id'])['obstacles'] === ['already_credited'], 'A line is credited once');
$state = $notesState();
fails(fn () => $approve($whole), FinanceConflict::class);
check($notesState() === $state, 'A refused approval leaves nothing behind');
$decide($second, $whole['approval_id'], false);
check($notes->find($whole['id'])['status'] === 'rejected'
    && array_diff([$noted, $one['id']], $issuedOnes = array_column($notes->list(['invoice_id' => $three['id'], 'status' => 'issued'], 1)['data'], 'id')) === [] && count($issuedOnes) === 2, 'Rejected');
$approve($ask($three['id']));
check($credited($three['id']) === '3.03', 'Voided');
check($receivable($three['id']) === ['pesos' => '0.00', 'amount' => '0.00'], 'Receivables at zero in both currencies: '.json_encode($receivable($three['id'])));
fails(fn () => $ask($three['id']), FinanceConflict::class);

// Invoicing again: two processes, one invoice. And as many times as needed.
$again = $byHand(array_column($cents, 'service'));
check($contend('issue', $arguments($again), fn () => $issue($again), 'transactionid') === ['conflict' => true], 'Invoiced again once');
$latest = DB::table('apollo_finance_invoice_lines')->where('service_id', $cents[0]['service'])->orderByDesc('round')->first();
check($latest->round === 2 && $credited($latest->invoice_id) === '0.00' && $credited($three['id']) === '3.03', 'Second round');
$approve($ask($latest->invoice_id));
$third = $issue($again);
check(DB::table('apollo_finance_invoice_lines')->where('service_id', $cents[0]['service'])->count() === 3 && $third['total_amount'] === '3.03', 'Third round');
$repeated = (array) DB::table('apollo_finance_invoice_lines')->where('invoice_id', $third['id'])->where('position', 1)->first();
fails(fn () => DB::transaction(fn () => DB::table('apollo_finance_invoice_lines')->insert([...$repeated, 'position' => 9, 'round' => 9])), UniqueConstraintViolationException::class);

// The exceptions forget what was credited.
$touch($cents[2]['reservation'], ['status' => 'cancelled', 'status_reason' => 'Motivo']);
$excepted = static fn (): bool => in_array($cents[2]['service'], array_column($invoices->exceptions(1)['data'], 'service_id'), true);
check($excepted(), 'Cancelled after invoicing');
$approve($ask($third['id'], [$cents[2]['service']]));
check(! $excepted() && $invoices->pending($january1, ['agency_id' => $costa], 1)['data'][0]['reason'] === 'cancelled', 'Credited, so it is no longer an exception');

// Dates: the day of the approval, in an open month, even when the month of the invoice is closed.
$may = $open('2031-05');
$inMay = $reserve($ofCosta, ['date' => '2031-05-02', 'currency' => 'DOP', 'amount' => '80.00']);
$byDate = static fn (string $date, array $service): array => $issue(InvoiceRequest::ofServices(BusinessDate::on($date), [$service['service']]));
$mayInvoice = $byDate('2031-05-10', $inMay);
$periods->close($uuid(), $may['id'], 1);
$late = $ask($mayInvoice['id']);
$clock->day = '2031-05-20';
check($notes->find($late['id'])['obstacles'] === ['period_not_open'], 'The second person is told');
$state = $notesState();
fails(fn () => $approve($late), FinanceConflict::class);
check($notesState() === $state && $notes->find($late['id'])['status'] === 'pending', 'The request waits for an open month');
$clock->day = '2031-12-05';
$approve($late);
check($notes->find($late['id'])['note_date'] === '2031-12-05' && $receivable($mayInvoice['id'])['pesos'] === '0.00', 'Closed month of the invoice');
$ahead = $byDate('2032-01-20', $inMay);
$early = $ask($ahead['id']);
$approve($early);
check($notes->find($early['id'])['note_date'] === '2032-01-20', 'Never earlier than its invoice');

// Joint rollback, and a note without lines.
$kept = $byDate('2031-12-01', $inMay);
$pendingNote = $ask($kept['id']);
$state = $notesState();
fails(fn () => DB::transaction(function () use ($approve, $pendingNote): void {
    $approve($pendingNote);
    throw new DomainException;
}), DomainException::class);
check($notesState() === $state && $notes->find($pendingNote['id'])['status'] === 'pending', 'Joint rollback of the note, its approval and AureusERP');
$refused = null;
try {
    DB::transaction(function () use ($pendingNote, $noted): void {
        DB::table('apollo_finance_credit_notes')->insert([...(array) DB::table('apollo_finance_credit_notes')->where('id', $noted)->first(), 'id'     => $pendingNote['id'],
            'entry_id'                                                                                                                                => DB::table('apollo_finance_entries')->whereNotIn('id', DB::table('apollo_finance_credit_notes')->select('entry_id'))->where('operator_id', OPERATOR)->value('id')]);
    });
} catch (PDOException $error) {
    $refused = $error->getCode().' '.$error->getMessage();
}
check(str_starts_with((string) $refused, '23514') && str_contains((string) $refused, 'A credit note needs its lines') && $notesState() === $state, 'Note without lines: '.$refused);

// Approval against the closure of its month, both ways.
$june = $open('2031-06');
$clock->day = '2031-06-10';
$inJune = $byDate('2031-06-01', $reserve($ofCosta, ['date' => '2031-06-01', 'currency' => 'DOP', 'amount' => '81.00']));
$closedAfter = $ask($inJune['id']);
check($contend('close', ['id' => $june['id'], 'revision' => 1], fn () => $approve($closedAfter), 'transactionid')['status'] === 'closed'
    && $notes->find($closedAfter['id'])['status'] === 'issued', 'The closure waits for the approval');
$july = $open('2031-07');
$clock->day = '2031-07-10';
$inJuly = $ask($byDate('2031-07-01', $reserve($ofCosta, ['date' => '2031-07-01', 'currency' => 'DOP', 'amount' => '82.00']))['id']);
check($contend('decide', ['id' => $inJuly['approval_id'], 'decider' => $colleague, 'today' => '2031-07-10'], fn () => $periods->close($uuid(), $july['id'], 1), 'transactionid') === ['conflict' => true]
    && $notes->find($inJuly['id'])['status'] === 'pending', 'No note slips into a month being closed');
$clock->day = '2031-12-05';

// Isolation and permissions.
fails(fn () => $as($branchB, fn () => $ask($kept['id'])), FinanceNotFound::class);
fails(fn () => $as($branchB, fn () => $notes->find($noted)), FinanceNotFound::class);
check($as($branchB, fn () => $notes->list([], 1))['data'] === [], 'A branch does not see the notes of another');
$kinds = static fn (AuthorizedActor $actor): array => array_values(array_unique(array_column($as($actor, fn () => $approvals->list([], 1))['data'], 'kind')));
check(! in_array('credit_note', $kinds($branchB), true) && in_array('credit_note', $kinds($branchA), true), 'Nor their approvals');
$ofBranchA = $as($branchA, fn () => $ask($kept['id']));
check($as($branchA, fn () => $notes->find($ofBranchA['id']))['requested_by_name'] === 'Synthetic finance actor', 'A branch asks for its own invoices');
foreach ([fn () => $ask($kept['id']), fn () => $notes->find($noted)] as $foreign) {
    fails(fn () => $as($member(OTHER_OPERATOR), $foreign), FinanceNotFound::class);
}
check($as($member(OTHER_OPERATOR), fn () => $notes->list([], 1))['data'] === [], 'Another operator sees nothing');
foreach ([['finance.view'], ['finance.view', 'finance.treasury', 'finance.refund']] as $capabilities) {
    fails(fn () => $as($member(OPERATOR, null, $capabilities), fn () => $ask($kept['id'])), AccessDenied::class);
}
foreach ([fn () => $notes->list([], 1), fn () => $notes->find($noted)] as $read) {
    fails(fn () => $as($member(OPERATOR, null, ['reservations.view']), $read), AccessDenied::class);
}
fails(fn () => $approvals->request($uuid(), CreditNoteApproval::KIND, $uuid(), 1, 'Motivo'), FinanceNotFound::class);
check(preg_match('/supplier|cost_|NOTA-INTERNA|8095550199|privado@/i', json_encode([$notes->list([], 1), $notes->find($noted)], JSON_THROW_ON_ERROR)) === 0, 'Neither supplier, cost, contact nor internal notes');

// Voiding the invoice of 500 services.
$started = hrtime(true);
DB::flushQueryLog();
DB::enableQueryLog();
$approve($ask($large['id']));
$queries = count(DB::getQueryLog());
DB::disableQueryLog();
$elapsed = (int) ((hrtime(true) - $started) / 1e6);
check($credited($large['id']) === $large['total_amount'] && $receivable($large['id']) === ['pesos' => '0.00', 'amount' => '0.00'] && $queries < 250 && $elapsed < 15000, "Void of 500 services: $queries queries, $elapsed ms");
echo "Void of 500 services: $queries queries, $elapsed ms\n";
