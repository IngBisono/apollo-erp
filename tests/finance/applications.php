<?php

declare(strict_types=1);

use Apollo\Finance\Application\ApplicationRelease;
use Apollo\Finance\Application\Applications;
use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\FinanceNotFound;
use Apollo\Finance\Application\Receivables;
use Apollo\Identity\Contracts\AccessDenied;
use Illuminate\Support\Facades\DB;

// Receipts that pay invoices. It shares the helpers of the previous files. Today is 5 December 2031: the dollar is worth 70, and 58.98765432 on the invoices.

$applications = $app->make(Applications::class);
$receivables = $app->make(Receivables::class);
$apply = static fn (string $receipt, string $invoice, string $amount, ?string $id = null): array => $applications->apply($id ?? $uuid(), $receipt, $invoice, $amount);
$undo = static fn (array $application): array => $applications->requestRelease($uuid(), $application['id'], $application['revision'], 'Era de otra factura');
$duna = $agency('Agencia Duna');
/** Invoice of one or more services of that agency. */
$bill = static fn (array $amounts, string $currency = 'USD', array $header = []): array => $issue($byHand(array_map(
    static fn (string $amount): string => $reserve(['agency_id' => $duna, 'branch_id' => 'branch-a', ...$header], ['date' => '2031-01-04', 'currency' => $currency, 'amount' => $amount])['service'], $amounts)));
$pay = static fn (string $amount, string $currency = 'USD', array $change = []): array => $receive(['agencyId' => $duna, 'amount' => $amount, 'currency' => $currency, ...$change]);
$owed = static fn (string $invoice): array => $receivables->invoices(['invoice_id' => $invoice], 1)['data'][0];
$left = static fn (string $receipt): string => $receipts->find($receipt)['unapplied_amount'];
/** What one receipt leaves in the advances, in pesos and in its currency. */
$advance = static fn (string $receipt): array => (array) DB::selectOne(<<<'SQL'
    SELECT round(-sum(l.balance), 2)::text AS pesos, round(-sum(l.amount_currency), 2)::text AS amount FROM apollo_finance_receipts r
        JOIN apollo_finance_entries e ON e.operator_id = r.operator_id AND r.entry_id IN (e.id, e.reverses_entry_id, e.receipt_entry_id)
        JOIN accounts_account_move_lines l ON l.move_id = e.move_id
        JOIN apollo_finance_accounts a ON a.operator_id = r.operator_id AND a.account_id = l.account_id AND a.role = 'customer_advances' WHERE r.id = ?
    SQL, [$receipt]);
/** The same for the receivable of one invoice, with what paid it. */
$debt = static fn (string $invoice): array => (array) DB::selectOne(<<<'SQL'
    SELECT round(sum(l.balance), 2)::text AS pesos, round(sum(l.amount_currency), 2)::text AS amount FROM apollo_finance_invoices i
        JOIN apollo_finance_entries e ON e.operator_id = i.operator_id AND i.entry_id IN (e.id, e.reverses_entry_id, e.invoice_entry_id)
        JOIN accounts_account_move_lines l ON l.move_id = e.move_id
        JOIN apollo_finance_accounts a ON a.operator_id = i.operator_id AND a.account_id = l.account_id AND a.role = 'receivable' WHERE i.id = ?
    SQL, [$invoice]);
$zero = ['pesos' => '0.00', 'amount' => '0.00'];
$applicationState = fn (): array => [$ledgerState(), DB::table('apollo_finance_receipt_applications')->count(), DB::table('apollo_finance_receipt_releases')->count()];

// Parts in dollars that do not add up when each one is rounded: the receivable and the advance still end in zero in both currencies.
$invoice = $bill(['100.01']);
$first = $pay('100.00');
$rest = $pay('50.00');
$difference = $balance('exchange_difference');
$partial = $uuid();
$applied = $apply($first['id'], $invoice['id'], '33.33', $partial);
check($applied['status'] === 'applied' && $applied['revision'] === 1 && $applied['applied_amount'] === '33.33' && $applied['application_date'] === '2031-12-05' && $applied['releases'] === []
    && $applied['receipt_number'] === $first['number'] && $applied['invoice_number'] === $invoice['number'], 'Application: '.json_encode($applied));
$entry = $entries->find($applied['entry_id']);
check($entry['journal'] === 'general' && $entry['branch_id'] === 'branch-a' && $linesOf($entry['id'])
    === [['customer_advances', '2333.10', '0.00', '33.33'], ['receivable', '0.00', '1966.06', '-33.33'], ['exchange_difference', '0.00', '367.04', '0.00']], 'Its entry: '.json_encode($linesOf($entry['id'])));
$state = $applicationState();
check($apply($first['id'], $invoice['id'], '33.33', $partial) == $applied && $applicationState() === $state, 'A retry applies nothing else');
fails(fn () => $apply($first['id'], $invoice['id'], '33.34', $partial), FinanceConflict::class);
$apply($first['id'], $invoice['id'], '33.33');
$apply($first['id'], $invoice['id'], '33.34');
check($left($first['id']) === '0.00' && $advance($first['id']) === $zero && $owed($invoice['id'])['balance'] === '0.01' && $owed($invoice['id'])['status'] === 'open', 'One cent left: '.json_encode($owed($invoice['id'])));
$last = $apply($rest['id'], $invoice['id'], '0.01');
check($debt($invoice['id']) === $zero && $owed($invoice['id'])['status'] === 'settled' && $left($rest['id']) === '49.99' && $advance($rest['id']) === ['pesos' => '3499.30', 'amount' => '49.99'], 'Settled: '.json_encode([$debt($invoice['id']), $advance($rest['id'])]));
// 100.01 dollars received at 70 and invoiced at 58.98765432.
check(round((float) $balance('exchange_difference')['pesos'] - (float) $difference['pesos'], 2) === round(5899.36 - 7000.70, 2) && $balance('exchange_difference')['amount'] === $difference['amount'],
    'The difference is worth no dollar: '.json_encode([$difference, $balance('exchange_difference')]));

// In pesos there is no difference, and one receipt pays several invoices.
$inPesos = [$bill(['60.00'], 'DOP'), $bill(['40.00'], 'DOP', ['branch_id' => 'branch-b'])];
$cashed = $pay('110.00', 'DOP', ['method' => 'cash', 'reference' => null]);
$ofPesos = $apply($cashed['id'], $inPesos[0]['id'], '60.00');
check(count($linesOf($ofPesos['entry_id'])) === 2 && $apply($cashed['id'], $inPesos[1]['id'], '40.00')['status'] === 'applied' && $left($cashed['id']) === '10.00' && $debt($inPesos[1]['id']) === $zero, 'Two invoices and an overpayment');
// Services of several branches, paid in the box of one of them by somebody of the whole operator.
$shared = $issue($byHand([$reserve(['agency_id' => $duna, 'branch_id' => 'branch-a'], ['date' => '2031-01-05', 'currency' => 'DOP', 'amount' => '5.00'])['service'],
    $reserve(['agency_id' => $duna, 'branch_id' => 'branch-b'], ['date' => '2031-01-05', 'currency' => 'DOP', 'amount' => '5.00'])['service']]));
check($shared['branch_id'] === null && $entries->find($apply($cashed['id'], $shared['id'], '10.00')['entry_id'])['branch_id'] === null && $owed($shared['id'])['status'] === 'settled', 'Invoice of several branches');

$target = $bill(['20.00']);
$source = $pay('30.00');
$state = $applicationState();
foreach ([
    [$source['id'], $target['id'], '20.01', FinanceConflict::class], [$cashed['id'], $target['id'], '1.00', FinanceConflict::class], [$rest['id'], $target['id'], '50.00', FinanceConflict::class],
    [$receive(['amount' => '1.00'])['id'], $target['id'], '1.00', FinanceConflict::class], [$source['id'], $target['id'], '0.00', FinanceConflict::class], [$source['id'], $invoice['id'], '0.01', FinanceConflict::class],
    [$uuid(), $target['id'], '1.00', FinanceNotFound::class], [$source['id'], $uuid(), '1.00', FinanceNotFound::class], [$paid, $target['id'], '1.00', FinanceConflict::class],
] as [$from, $to, $amount, $refusal]) {
    $state = $applicationState();
    fails(fn () => $apply($from, $to, $amount), $refusal);
    check($applicationState() === $state, 'A refused application leaves nothing behind');
}
fails(fn () => DB::transaction(function () use ($apply, $source, $target): void {
    $apply($source['id'], $target['id'], '1.00');
    throw new DomainException;
}), DomainException::class);
check($applicationState() === $state && $left($source['id']) === '30.00', 'Joint rollback of the application and AureusERP');

// The database refuses what the application would not do, whatever door it comes through.
$row = (array) DB::table('apollo_finance_receipt_applications')->where('id', $last['id'])->first();
$frozen(fn () => DB::table('apollo_finance_receipt_applications')->insert([...$row, 'id' => $uuid(), 'invoice_id' => $target['id'], 'entry_id' => $loose['id']]));
foreach (['apollo_finance_receipt_applications', 'apollo_finance_receipt_releases'] as $table) {
    $frozen(fn () => DB::table($table)->update(['amount' => 1]));
    $frozen(fn () => DB::table($table)->delete());
}

// Two processes at once: an invoice is never paid twice, a receipt is never spent twice, and equal requests apply once.
$contest = ['receipt' => $source['id'], 'invoice' => $target['id'], 'amount' => '15.00'];
$other = $pay('15.00');
check($contend('apply', ['id' => $uuid(), ...$contest], fn () => $apply($other['id'], $target['id'], '15.00'), 'advisory') === ['conflict' => true] && $owed($target['id'])['balance'] === '5.00', 'Two receipts, one invoice');
$another = $bill(['30.00']);
check($contend('apply', ['id' => $uuid(), 'receipt' => $source['id'], 'invoice' => $target['id'], 'amount' => '5.00'], fn () => $apply($source['id'], $another['id'], '30.00'), 'advisory') === ['conflict' => true]
    && $left($source['id']) === '0.00', 'One receipt, two invoices');
$fresh = $pay('10.00');
$equal = $uuid();
check($contend('apply', ['id' => $equal, 'receipt' => $fresh['id'], 'invoice' => $target['id'], 'amount' => '5.00'], fn () => $apply($fresh['id'], $target['id'], '5.00', $equal), 'advisory')['id'] === $equal
    && $left($fresh['id']) === '5.00' && $debt($target['id']) === $zero, 'Two equal requests apply once');

// Applying against crediting: whoever arrives second sees what the first one did.
$disputed = $bill(['10.00', '10.00']);
$noteAsked = $ask($disputed['id'], [$invoices->find($disputed['id'])['lines'][0]['service_id']]);
$sum = $pay('20.00');
check($contend('decide', ['id' => $noteAsked['approval_id'], 'decider' => $colleague], fn () => $apply($sum['id'], $disputed['id'], '20.00'), 'advisory')['status'] === 'approved', 'The note waits and is issued');
check($owed($disputed['id'])['applied_amount'] === '10.00' && $owed($disputed['id'])['credited_amount'] === '10.00' && $debt($disputed['id']) === $zero && $left($sum['id']) === '10.00', 'It released what was paid in excess: '.json_encode($owed($disputed['id'])));
$credits = $bill(['10.00', '10.00']);
$noteAsked = $ask($credits['id'], [$invoices->find($credits['id'])['lines'][0]['service_id']]);
$sum = $pay('20.00');
check($contend('apply', ['id' => $uuid(), 'receipt' => $sum['id'], 'invoice' => $credits['id'], 'amount' => '20.00'], fn () => $approve($noteAsked), 'advisory') === ['conflict' => true]
    && $owed($credits['id'])['balance'] === '10.00' && $left($sum['id']) === '20.00', 'Nobody pays what was credited');

// A credit note over what was paid takes it back from the last application to the first, and the money is in favor of the customer.
$covered = $bill(['60.03', '39.98']);
$covers = [$pay('70.00'), $pay('30.01')];
$parts = [$apply($covers[0]['id'], $covered['id'], '70.00'), $apply($covers[1]['id'], $covered['id'], '30.01')];
$partly = $ask($covered['id'], [$invoices->find($covered['id'])['lines'][1]['service_id']]);
$approve($partly);
check([$left($covers[0]['id']), $left($covers[1]['id'])] === ['9.97', '30.01'] && $debt($covered['id']) === $zero && $owed($covered['id'])['applied_amount'] === '60.03', 'The last one first: '.json_encode([$left($covers[0]['id']), $left($covers[1]['id'])]));
$history = $applications->list(['invoice_id' => $covered['id']], 1)['data'];
check(array_column($history, 'id') === [$parts[1]['id'], $parts[0]['id']] && array_column($history, 'status') === ['released', 'applied'] && array_column($history, 'revision') === [2, 2]
    && $history[1]['releases'][0]['cause'] === 'credit_note' && $history[1]['releases'][0]['amount'] === '9.97' && $history[1]['releases'][0]['approval_id'] === $partly['approval_id'] && $history[1]['applied_by_name'] === 'Synthetic finance actor', 'Traced: '.json_encode($history));
check($found(['agency_id' => $duna, 'unapplied' => 'true', 'currency' => 'USD']) !== [] && in_array($covers[1]['id'], $found(['unapplied' => 'true']), true) && ! in_array($first['id'], $found(['unapplied' => 'true']), true)
    && in_array($first['id'], $found(['unapplied' => 'false']), true), 'In favor of the customer and in sight');
$approve($ask($covered['id']));
check($owed($covered['id'])['applied_amount'] === '0.00' && $debt($covered['id']) === $zero && $advance($covers[0]['id'])['amount'] === '70.00' && $advance($covers[0]['id'])['pesos'] === '4900.00', 'Voided: everything returns');

// Undoing an application takes a second person, and is compensated without touching the money.
$wrong = $bill(['25.00']);
$mistaken = $apply($covers[0]['id'], $wrong['id'], '25.00');
$bank = $balance('bank_usd', 'branch-a');
$undoing = $undo($mistaken);
check($undoing['kind'] === 'application_release' && $undoing['subject'] === 'Retirar USD 25.00 del cobro '.$covers[0]['number'].' aplicado a la factura '.$wrong['number'].' · Agencia Duna'
    && $applications->list(['receipt_id' => $covers[0]['id']], 1)['data'][0]['pending_release_approval_id'] === $undoing['id'] && $debt($wrong['id']) === $zero, 'Request: '.$undoing['subject']);
fails(fn () => $undo($mistaken), FinanceConflict::class);
fails(fn () => $decide($member(OPERATOR, null, $all, $uuid()), $undoing['id'], true), AccessDenied::class);
$rival = $contend('decide', ['id' => $undoing['id'], 'decider' => $colleague], fn () => $decide($second, $undoing['id'], true), 'transactionid');
$undone = $applications->list(['invoice_id' => $wrong['id']], 1)['data'][0];
check($rival === ['conflict' => true] && $undone['status'] === 'released' && $undone['releases'][0]['cause'] === 'application_release' && $undone['applied_amount'] === '0.00', 'Undone once: '.json_encode($undone));
check($debt($wrong['id'])['amount'] === '25.00' && $debt($wrong['id'])['pesos'] === '1474.69' && $left($covers[0]['id']) === '70.00' && $balance('bank_usd', 'branch-a') === $bank, 'The debt is back and the bank did not move: '.json_encode($debt($wrong['id'])));
fails(fn () => $undo($undone), FinanceConflict::class);
fails(fn () => $undo(['id' => $uuid(), 'revision' => 1]), FinanceNotFound::class);
// What the second person read must still be true.
$split = $bill(['10.00', '10.00']);
$whole = $apply($covers[0]['id'], $split['id'], '20.00');
$stale = $undo($whole);
$approve($ask($split['id'], [$invoices->find($split['id'])['lines'][0]['service_id']]));
fails(fn () => $decide($second, $stale['id'], true), FinanceConflict::class);
$decide($second, $stale['id'], false);
$decide($second, $undo($applications->list(['receipt_id' => $covers[0]['id']], 1)['data'][0])['id'], true);
check($owed($split['id'])['balance'] === '10.00' && $left($covers[0]['id']) === '70.00', 'Asked again with what was left');

// Reversing a receipt that already pays: its invoices are owed again, with the same decision.
$bounced = $pay('45.00');
$apply($bounced['id'], $wrong['id'], '25.00');
$apply($bounced['id'], $split['id'], '10.00');
$reversing = $takeBack($bounced['id']);
check(str_ends_with($reversing['subject'], ' · retira 35.00 aplicado a facturas'), 'The second person knows: '.$reversing['subject']);
$more = $bill(['5.00']);
fails(fn () => $apply($bounced['id'], $more['id'], '5.00'), FinanceConflict::class);
$decide($second, $reversing['id'], true);
check($receipts->find($bounced['id'])['status'] === 'reversed' && $left($bounced['id']) === '0.00' && $advance($bounced['id']) === $zero && $owed($wrong['id'])['balance'] === '25.00'
    && $owed($split['id'])['balance'] === '10.00' && $debt($wrong['id'])['pesos'] === '1474.69', 'Reversed with its applications');
$racing = $pay('5.00');
$racingAsked = $takeBack($racing['id']);
$decide($second, $racingAsked['id'], false);
check($contend('apply', ['id' => $uuid(), 'receipt' => $racing['id'], 'invoice' => $more['id'], 'amount' => '5.00'], fn () => $takeBack($racing['id']), 'advisory') === ['conflict' => true], 'Nothing is applied while a reversal is decided');

// Months: the day it is applied must be in an open one.
$september = $open('2031-09');
$clock->day = '2031-09-10';
$early = $receive(['agencyId' => $duna, 'currency' => 'DOP', 'amount' => '8.00', 'date' => '2031-09-10']);
$small = $bill(['4.00', '4.00'], 'DOP');
check($apply($early['id'], $small['id'], '1.00')['application_date'] === '2031-09-10', 'The day it is applied');
check($contend('apply', ['id' => $uuid(), 'receipt' => $early['id'], 'invoice' => $small['id'], 'amount' => '1.00', 'today' => '2031-09-10'], fn () => $periods->close($uuid(), $september['id'], 1), 'transactionid') === ['conflict' => true]
    && $owed($small['id'])['balance'] === '7.00', 'No application slips into a month being closed');
try {
    $apply($early['id'], $small['id'], '1.00');
    check(false, 'The month is closed');
} catch (FinanceConflict $conflict) {
    check($conflict->errorCode === FinanceConflict::PERIOD_NOT_OPEN, 'It says why: '.$conflict->errorCode);
}
$clock->day = '2031-12-05';
// Whoever downloads the first PDF holds the invoice while it is drawn: the application waits and is not refused.
check($contend('apply', ['id' => $uuid(), 'receipt' => $early['id'], 'invoice' => $small['id'], 'amount' => '1.00'], fn () => $documents->download($uuid(), $small['id']), 'advisory')['application_date'] === '2031-12-05',
    'Later, in an open month and after the download');
$october = $open('2031-10');
$clock->day = '2031-10-10';
$held = $receive(['agencyId' => $duna, 'currency' => 'DOP', 'amount' => '8.00', 'date' => '2031-10-10']);
check($contend('close', ['id' => $october['id'], 'revision' => 1], fn () => $apply($held['id'], $small['id'], '1.00'), 'transactionid')['status'] === 'closed' && $owed($small['id'])['balance'] === '5.00', 'The closure waits for the application');
$clock->day = '2031-12-05';

// Balances: by status, customer and date.
$listing = static fn (array $filters): array => array_column($receivables->invoices(['agency_id' => $duna, ...$filters], 1)['data'], 'balance', 'invoice_id');
$openUsd = $listing(['status' => 'open', 'currency' => 'USD']);
check($openUsd == [$wrong['id'] => '25.00', $split['id'] => '10.00', $more['id'] => '5.00', $credits['id'] => '10.00'], 'Open balances: '.json_encode($openUsd));
check(! in_array('0.00', $listing(['status' => 'open']), true) && array_unique(array_values($listing(['status' => 'settled']))) === ['0.00'] && $listing(['from' => '2031-01-16']) === [], 'By status and date');

// Statement: every document that changes the debt, with the balance it leaves, and the same total as the open invoices less the money in favor.
$statement = $receivables->statement(['agency_id' => $duna, 'currency' => 'USD'], 1);
$sums = array_map(static fn (string $amount): float => (float) $amount, $statement['summary']);
check($statement['customer']['name'] === 'Agencia Duna' && $statement['has_more'] && $statement['data'][0]['balance'] === $statement['summary']['balance'] && $statement['summary']['receivable'] === '50.00'
    && round($sums['receivable'] - $sums['unapplied'], 2) === $sums['balance'] && round($sums['invoiced'] - $sums['credited'] - $sums['received'], 2) === $sums['balance'], 'Statement: '.json_encode($statement['summary']));
$running = [];
for ($page = 1; $page <= 9; $page++) {
    array_push($running, ...($chunk = $receivables->statement(['agency_id' => $duna, 'currency' => 'USD'], $page))['data']);
    if (! $chunk['has_more']) {
        break;
    }
}
$total = 0;
foreach (array_reverse($running) as $movement) {
    $total += (int) round((float) $movement['amount'] * 100);
    check((int) round((float) $movement['balance'] * 100) === $total, 'Running balance: '.json_encode($movement));
}
check(array_values(array_unique(array_column($running, 'type'))) !== ['invoice'] && array_diff(['invoice', 'credit_note', 'receipt', 'receipt_reversal'], array_column($running, 'type')) === [], 'Every kind of document');
$recent = $receivables->statement(['agency_id' => $duna, 'currency' => 'USD', 'from' => '2031-12-01', 'to' => '2031-12-31'], 1);
check(! in_array('invoice', array_column($recent['data'], 'type'), true) && $recent['summary'] === $statement['summary'] && $recent['data'][0] === $statement['data'][0], 'The dates choose movements, not balances');
$ofHolder = $receivables->statement(['reservation_id' => $direct['reservation'], 'currency' => 'DOP'], 1);
check($ofHolder['customer']['type'] === 'holder' && $ofHolder['summary']['balance'] === '-500.00' && $ofHolder['summary']['unapplied'] === '500.00', 'A direct sale paid in advance: '.json_encode($ofHolder['summary']));
check($receivables->statement(['agency_id' => $duna, 'currency' => 'DOP'], 1)['summary']['received'] === '126.00', 'Each currency apart');

// Aging from the due date (same as invoice date when no payment terms existed at issue), at both edges of every bucket.
$aged = static function (string $day) use ($clock, $receivables, $duna): array {
    $clock->day = $day;
    $result = $receivables->aging(['agency_id' => $duna, 'currency' => 'USD'], 1);
    $clock->day = '2031-12-05';
    check($result['as_of'] === $day && count($result['data']) === 1 && $result['data'][0]['total'] === '50.00' && $result['totals'][0]['total'] === '50.00', 'Aging: '.json_encode($result));

    return array_keys(array_filter(array_diff_key($result['data'][0], ['customer' => 1, 'currency' => 1, 'total' => 1]), static fn (string $amount): bool => $amount === '50.00'));
};
foreach (['2031-01-15' => 'not_due', '2031-01-16' => 'days_1_30', '2031-02-14' => 'days_1_30', '2031-02-15' => 'days_31_60', '2031-03-16' => 'days_31_60', '2031-03-17' => 'days_61_90', '2031-04-15' => 'days_61_90', '2031-04-16' => 'days_over_90'] as $day => $bucket) {
    check($aged($day) === [$bucket], $day.' is '.$bucket.': '.json_encode($aged($day)));
}
$everyone = $receivables->aging([], 1);
check(array_column($everyone['totals'], 'currency') === ['DOP', 'USD'] && array_diff(array_column($everyone['data'], 'currency'), ['DOP', 'USD']) === [], 'Totals by currency');

// Isolation and permissions.
$elsewhere = $pay('6.00', 'DOP', ['branchId' => 'branch-b']);
$here = $bill(['6.00'], 'DOP');
foreach ([[$elsewhere['id'], $here['id']], [$early['id'], $shared['id']]] as [$from, $to]) {
    fails(fn () => $as($branchA, fn () => $apply($from, $to, '1.00')), FinanceNotFound::class);
}
$crossed = $apply($elsewhere['id'], $here['id'], '6.00');
$seen = $as($branchA, fn () => $applications->list(['invoice_id' => $here['id']], 1))['data'][0];
check($seen['receipt_id'] === null && $seen['receipt_number'] === null && $seen['invoice_id'] === $here['id'] && $seen['applied_amount'] === '6.00', 'A branch sees that its invoice was paid, not the box of the other');
check($as($branchB, fn () => $applications->list(['receipt_id' => $elsewhere['id']], 1))['data'][0]['invoice_id'] === null && $as($branchB, fn () => $applications->list(['receipt_id' => $early['id']], 1))['data'] === [], 'And the other way around');
fails(fn () => $as($branchA, fn () => $undo($crossed)), FinanceNotFound::class);
$ownApplied = $as($branchA, fn () => $apply($early['id'], $small['id'], '1.00'));
$ownUndo = $as($branchA, fn () => $undo($ownApplied));
check(in_array('application_release', $kinds($branchA), true) && ! in_array('application_release', $kinds($branchB), true), 'Each branch, its requests');
$decide($second, $ownUndo['id'], true);
check(array_diff(array_column($as($branchB, fn () => $receivables->invoices([], 1))['data'], 'branch_id'), ['branch-b']) === [] && $as($branchB, fn () => $receivables->invoices(['invoice_id' => $here['id']], 1))['data'] === [], 'Balances of its invoices only');
check($as($branchB, fn () => $receivables->statement(['agency_id' => $duna, 'currency' => 'USD'], 1))['data'] === [] && $as($branchB, fn () => $receivables->aging(['currency' => 'USD', 'agency_id' => $duna], 1))['data'] === [], 'Nothing in dollars in the other branch');
$foreigner = $member(OTHER_OPERATOR);
foreach ([fn () => $apply($early['id'], $small['id'], '1.00'), fn () => $undo($crossed), fn () => $receivables->statement(['agency_id' => $duna, 'currency' => 'USD'], 1)] as $foreign) {
    fails(fn () => $as($foreigner, $foreign), FinanceNotFound::class);
}
check($as($foreigner, fn () => [$receivables->invoices([], 1)['data'], $receivables->aging([], 1)['data'], $applications->list(['invoice_id' => $here['id']], 1)['data']]) === [[], [], []], 'Another operator sees nothing');
foreach ([['finance.view'], ['finance.view', 'finance.treasury', 'finance.invoice', 'finance.refund']] as $capabilities) {
    foreach ([fn () => $apply($early['id'], $small['id'], '1.00'), fn () => $undo($crossed)] as $write) {
        fails(fn () => $as($member(OPERATOR, null, $capabilities), $write), AccessDenied::class);
    }
}
foreach ([fn () => $applications->list(['invoice_id' => $here['id']], 1), fn () => $receivables->invoices([], 1), fn () => $receivables->aging([], 1), fn () => $receivables->statement(['agency_id' => $duna, 'currency' => 'USD'], 1)] as $read) {
    fails(fn () => $as($member(OPERATOR, null, ['reservations.view']), $read), AccessDenied::class);
}
fails(fn () => $approvals->request($uuid(), ApplicationRelease::KIND, $uuid(), 1, 'Motivo'), FinanceNotFound::class);

// Every invoice and every receipt of the run agrees with the ledger.
DB::select('SELECT apollo_finance_verify_invoice(operator_id, id) FROM apollo_finance_invoices');
DB::select('SELECT apollo_finance_verify_receipt(operator_id, id) FROM apollo_finance_receipts');
