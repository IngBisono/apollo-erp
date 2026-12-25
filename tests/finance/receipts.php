<?php

declare(strict_types=1);

use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\FinanceNotFound;
use Apollo\Finance\Application\ReceiptReversal;
use Apollo\Finance\Application\Receipts;
use Apollo\Finance\Application\ReceiptStore;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\ReceiptDraft;
use Apollo\Finance\Interfaces\HandlesFinanceRequests;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\AuthorizedActor;
use Illuminate\Support\Facades\DB;

// Money received from the customers of invoices.php and credit-notes.php, whose helpers it shares. Today is 5 December 2031 and the dollar is worth 70.

$receipts = $app->make(Receipts::class);
$draft = static fn (array $change = []): ReceiptDraft => new ReceiptDraft(...[...['agencyId' => $costa, 'reservationId' => null, 'branchId' => 'branch-a', 'method' => 'transfer',
    'currency'                                                                               => 'USD', 'amount' => '100.01', 'reference' => 'TRX-001'], ...$change, 'date' => BusinessDate::on($change['date'] ?? '2031-12-05')]);
$receive = static fn (array $change = [], ?string $id = null): array => $receipts->register($id ?? $uuid(), $draft($change));
$takeBack = static fn (string $id, int $revision = 1): array => $receipts->requestReversal($uuid(), $id, $revision, 'Se registró dos veces');
$receiptState = fn (): array => [$ledgerState(), DB::table('apollo_finance_receipts')->count(), DB::table('apollo_finance_receipt_reversals')->count()];
$linesOf = static fn (string $entry): array => array_map(static fn (array $line): array => [$line['account']['role'], $line['debit'], $line['credit'], $line['amount']], $entries->find($entry)['lines']);
/** Balance of one account, in pesos and in its currency. */
$balance = static fn (string $role, ?string $branch = null): array => (array) DB::selectOne(<<<'SQL'
    SELECT round(coalesce(sum(l.balance), 0), 2)::text AS pesos, round(coalesce(sum(l.amount_currency), 0), 2)::text AS amount FROM apollo_finance_entries e
        JOIN accounts_account_move_lines l ON l.move_id = e.move_id
        JOIN apollo_finance_accounts a ON a.operator_id = e.operator_id AND a.account_id = l.account_id AND a.role = ? AND (?::text IS NULL OR a.branch_id = ?)
        WHERE e.operator_id = ?
    SQL, [$role, $branch, $branch, OPERATOR]);

// A transfer in dollars enters the bank of its branch at the rate of its day, and is owed to the customer.
$paid = $uuid();
$receivables = $balance('receivable');
$received = $receive([], $paid);
check($received['status'] === 'registered' && $received['revision'] === 1 && $received['rate'] === '70.00000000' && $received['amount'] === '100.01' && $received['unapplied_amount'] === '100.01' && ! array_key_exists('reversal', $received) && $receipts->find($paid)['reversal'] === null
    && $received['customer'] === ['type' => 'agency', 'agency_id' => $costa, 'reservation_id' => null, 'name' => 'Agencia Costa'] && $received['registered_by_user_id'] === $user, 'Receipt: '.json_encode($received));
$entry = $entries->find($received['entry_id']);
check($entry['number'] === $received['number'] && $entry['journal'] === 'bank_usd' && $entry['branch_id'] === 'branch-a' && $entry['entry_date'] === '2031-12-05'
    && $linesOf($entry['id']) === [['bank_usd', '7000.70', '0.00', '100.01'], ['customer_advances', '0.00', '7000.70', '-100.01']], 'Its entry: '.json_encode($entry));
check($balance('receivable') === $receivables, 'Nothing is applied on its own');
$state = $receiptState();
check($receive([], $paid) == $received && $receiptState() === $state, 'A retry receives nothing else');
fails(fn () => $receive(['amount' => '100.02'], $paid), FinanceConflict::class);

// Cash enters the cash box, also from a direct sale and from an agency that is no longer active.
$direct = $reserve([], ['date' => '2031-01-03', 'currency' => 'DOP', 'amount' => '500.00']);
$cash = $receive(['agencyId' => null, 'reservationId' => $direct['reservation'], 'method' => 'cash', 'currency' => 'DOP', 'amount' => '500.00', 'reference' => null, 'date' => '2031-12-01']);
check($cash['customer'] === ['type' => 'holder', 'agency_id' => null, 'reservation_id' => $direct['reservation'], 'name' => 'Titular Factura'] && $cash['rate'] === null && $cash['reference'] === null
    && $linesOf($cash['entry_id']) === [['cash_dop', '500.00', '0.00', '500.00'], ['customer_advances', '0.00', '500.00', '-500.00']], 'Cash: '.json_encode($cash));
DB::table('apollo_parties_profiles')->where('id', $costa)->update(['active' => false]);
$card = $receive(['method' => 'terminal', 'currency' => 'DOP', 'amount' => '20.00', 'branchId' => 'branch-b', 'reference' => 'Lote 12 · 4242']);
check($entries->find($card['entry_id'])['journal'] === 'bank_dop' && $card['branch_id'] === 'branch-b', 'An inactive agency still pays, in any branch');
DB::table('apollo_parties_profiles')->where('id', $costa)->update(['active' => true]);

// Which direct sales can pay: the same ones that registering accepts, found by their exact code.
$codeOf = static fn (string $reservation): string => DB::table('apollo_reservations')->where('id', $reservation)->value('code');
$saleOf = static fn (string $reservation): array => $receipts->directSale($codeOf($reservation));
check($saleOf($direct['reservation']) === ['reservation_id' => $direct['reservation'], 'reservation_code' => $codeOf($direct['reservation']), 'holder_name' => 'Titular Factura', 'branch_id' => null], 'Direct sale: '.json_encode($saleOf($direct['reservation'])));
$cancelled = $reserve(['branch_id' => 'branch-a', 'status' => 'cancelled', 'status_reason' => 'Motivo'], ['date' => '2031-01-03']);
$ofOtherBranch = $reserve(['branch_id' => 'branch-b'], ['date' => '2031-01-03']);
$ofOtherOperator = $reserve([], ['date' => '2031-01-03'], OTHER_OPERATOR);
$paysHolder = static fn (string $reservation): array => $receive(['agencyId' => null, 'reservationId' => $reservation, 'method' => 'cash', 'currency' => 'DOP', 'amount' => '1.00', 'reference' => null]);
foreach ([[$cancelled, null], [$ofOtherBranch, FinanceNotFound::class], [$direct, FinanceNotFound::class]] as [$case, $refusal]) {
    check($saleOf($case['reservation'])['reservation_id'] === $case['reservation'], 'The operator finds it');
    foreach ([$saleOf, $paysHolder] as $use) {
        $attempt = static fn () => DB::transaction(function () use ($as, $branchA, $use, $case): void {
            $as($branchA, fn () => $use($case['reservation']));
            throw new DomainException;
        });
        fails($attempt, $refusal ?? DomainException::class);
    }
}
foreach ([$cents[0]['reservation'], $ofOtherOperator['reservation']] as $hidden) {
    fails(fn () => $saleOf($hidden), FinanceNotFound::class);
}
fails(fn () => $receipts->directSale('R-999999'), FinanceNotFound::class);
fails(fn () => $as($member(OPERATOR, null, ['finance.view', 'finance.receivable']), fn () => $saleOf($direct['reservation'])), AccessDenied::class);
check($receipts->branches() === [['branch_id' => 'branch-a'], ['branch_id' => 'branch-b']] && $as($branchA, fn () => $receipts->branches()) === [['branch_id' => 'branch-a']]
    && $as($member(OTHER_OPERATOR), fn () => $receipts->branches()) === [['branch_id' => 'branch-a']], 'Branches with a cash box and a bank: '.json_encode($receipts->branches()));

$state = $receiptState();
$foreignAgency = $agency('Agencia Ajena de Cobros', OTHER_OPERATOR);
foreach ([
    [['agencyId' => $uuid()], FinanceNotFound::class], [['agencyId' => $foreignAgency], FinanceNotFound::class], [['agencyId' => null, 'reservationId' => $uuid()], FinanceNotFound::class],
    [['agencyId' => null, 'reservationId' => $cents[0]['reservation']], FinanceConflict::class], // It belongs to an agency.
    [['branchId' => 'branch-z'], FinanceConflict::class], [['date'                    => '2031-12-04'], FinanceConflict::class], // No branch, no approved rate.
    [['date' => '2031-02-01', 'currency' => 'DOP'], FinanceConflict::class], [['date' => '2031-12-06', 'currency' => 'DOP'], InvalidArgumentException::class], // Month not open, future.
] as [$change, $refusal]) {
    fails(fn () => $receive($change), $refusal);
}
foreach ([[['date' => '2031-12-04'], 'rate_missing'], [['date' => '2031-02-01', 'currency' => 'DOP'], 'period_not_open'], [['branchId' => 'branch-z'], 'conflict']] as [$change, $code]) {
    try {
        $receive($change);
        check(false, 'It must be refused');
    } catch (FinanceConflict $conflict) {
        check($conflict->errorCode === $code, $code.': '.$conflict->errorCode);
    }
}
// An operation that does not publish the code, like all the earlier ones, keeps answering the common one.
$handler = new class
{
    use HandlesFinanceRequests { respond as public; }
};
$answer = static fn (array $codes): string => $handler->respond(fn (): array => $receive(['date' => '2031-12-04']), $codes)->getData(true)['error']['code'];
check([$answer([]), $answer(['period_not_open']), $answer(['rate_missing'])] === ['conflict', 'conflict', 'rate_missing'], 'Only the declared codes are shown');
check($receiptState() === $state, 'A refused receipt leaves nothing behind');
fails(fn () => DB::transaction(function () use ($receive): void {
    $receive();
    throw new DomainException;
}), DomainException::class);
check($receiptState() === $state, 'Joint rollback of the receipt and AureusERP');

// The database refuses a receipt that says something else than its entry, and never forgets one.
$row = (array) DB::table('apollo_finance_receipts')->where('id', $paid)->first();
$loose = $post->post($uuid(), $sale('2031-12-05', 'DOP', '1.00', 'branch-a'));
$frozen(fn () => DB::table('apollo_finance_receipts')->insert([...$row, 'id' => $uuid(), 'entry_id' => $loose['id'], 'currency' => 'DOP', 'amount' => '1.00']));
$frozen(fn () => DB::table('apollo_finance_receipts')->where('id', $paid)->update(['amount' => 1]));
$frozen(fn () => DB::table('apollo_finance_receipts')->delete());

// Reversing takes a second person, and compensates at the rate of the receipt although the dollar has changed.
$clock->day = '2032-01-02';
$asked = $takeBack($paid);
check($asked['status'] === 'pending' && $asked['kind'] === 'receipt_reversal' && $asked['subject'] === 'Reversar el cobro '.$received['number'].' · USD 100.01 · Agencia Costa', 'Request: '.$asked['subject']);
$waiting = $receipts->find($paid);
check($waiting['status'] === 'registered' && $waiting['reversal']['status'] === 'pending' && $waiting['reversal']['reason'] === 'Se registró dos veces' && $waiting['reversal']['number'] === null
    && $waiting['registered_by_name'] === 'Synthetic finance actor', 'Asking changes nothing: '.json_encode($waiting));
fails(fn () => $takeBack($paid), FinanceConflict::class);
foreach ([$member(OPERATOR, null, $all), $member(OPERATOR, null, $all, $uuid()), new AuthorizedActor($colleague, $uuid(), OPERATOR, null, WRITE),
    new AuthorizedActor($colleague, $uuid(), OPERATOR, 'branch-a', $all)] as $unfit) {
    fails(fn () => $decide($unfit, $asked['id'], true), AccessDenied::class);
}
$frozen(fn () => $app->make(ReceiptStore::class)->reverse(OPERATOR, $paid, ['approval_id' => $asked['id'], 'entry_id' => $loose['id'], 'reversal_date' => '2031-12-05', 'reversed_by_user_id' => $colleague, 'reversed_at' => gmdate('c')]));
$decide($second, $asked['id'], false);
check($receipts->find($paid)['reversal'] === null, 'Rejected: it can be asked again');
$asked = $takeBack($paid);
$rival = $contend('decide', ['id' => $asked['id'], 'decider' => $colleague, 'today' => '2032-01-02'], fn () => $decide($second, $asked['id'], true), 'transactionid');
$reversed = $receipts->find($paid);
check($rival === ['conflict' => true] && $reversed['status'] === 'reversed' && $reversed['revision'] === 2 && $reversed['unapplied_amount'] === '0.00' && $reversed['reversal']['status'] === 'issued'
    && $reversed['reversal']['reversal_date'] === '2032-01-02' && $reversed['reversal']['decided_by_name'] === 'Synthetic second person', 'Reversed once: '.json_encode($reversed));
$compensation = $entries->find($reversed['reversal']['entry_id']);
check($compensation['rate'] === '70.00000000' && $compensation['journal'] === 'bank_usd' && $compensation['number'] === $reversed['reversal']['number']
    && $linesOf($compensation['id']) === [['customer_advances', '7000.70', '0.00', '100.01'], ['bank_usd', '0.00', '7000.70', '-100.01']], 'Its compensation: '.json_encode($compensation));
check($balance('bank_usd', 'branch-a') === ['pesos' => '0.00', 'amount' => '0.00'], 'The bank is back to zero in both currencies');
foreach ([1, 2] as $revision) {
    fails(fn () => $takeBack($paid, $revision), FinanceConflict::class);
}
$frozen(fn () => DB::table('apollo_finance_receipt_reversals')->update(['reversal_date' => '2032-01-03']));
$frozen(fn () => DB::table('apollo_finance_receipt_reversals')->delete());
fails(fn () => $approvals->request($uuid(), ReceiptReversal::KIND, $uuid(), 1, 'Motivo'), FinanceNotFound::class);

// Dates: never before the receipt, and only in an open month.
$clock->day = '2031-12-05';
$late = $receive(['currency' => 'DOP', 'amount' => '7.00']);
$lateAsked = $takeBack($late['id']);
$clock->day = '2031-02-10';
$decide($second, $lateAsked['id'], true);
check($receipts->find($late['id'])['reversal']['reversal_date'] === '2031-12-05', 'Never earlier than its receipt');
$clock->day = '2032-02-10';
$kept = $takeBack($card['id']);
$state = $receiptState();
fails(fn () => $decide($second, $kept['id'], true), FinanceConflict::class);
check($receiptState() === $state && $receipts->find($card['id'])['reversal']['status'] === 'pending', 'The request waits for an open month');
$clock->day = '2031-12-05';

// Two processes: one receipt per request, and none slips into a month being closed.
$twice = $uuid();
$count = DB::table('apollo_finance_receipts')->count();
$fields = ['id' => $twice, 'agency' => $costa, 'date' => '2031-12-05'];
check($contend('receive', $fields, fn () => $receive(['method' => 'cash', 'currency' => 'DOP', 'amount' => '9.00', 'reference' => null], $twice), 'advisory')['id'] === $twice
    && DB::table('apollo_finance_receipts')->count() === $count + 1, 'Two equal requests receive once');
$august = $open('2031-08');
check($contend('receive', ['id' => $uuid(), 'agency' => $costa, 'date' => '2031-08-05'], fn () => $periods->close($uuid(), $august['id'], 1), 'transactionid') === ['conflict' => true]
    && DB::table('apollo_finance_receipts')->count() === $count + 1, 'No receipt slips into a month being closed');

// Queries.
$found = static fn (array $filters): array => array_column($receipts->list($filters, 1)['data'], 'id');
$same = static fn (array $ids, array $filters): bool => array_diff($ids, $found($filters)) === [] && count($found($filters)) === count($ids);
check($same([$paid, $late['id']], ['status' => 'reversed']) && $same([$paid, $late['id']], ['unapplied' => 'false']) && ! in_array($paid, $found(['unapplied' => 'true']), true) && $same([$cash['id']], ['reservation_id' => $direct['reservation']]) && $same([$card['id']], ['branch_id' => 'branch-b'])
    && $same([$card['id']], ['method' => 'terminal']) && $same([$paid], ['currency' => 'USD']) && $same([$cash['id']], ['to' => '2031-12-01'])
    && $same([$paid, $late['id'], $card['id'], $twice], ['agency_id' => $costa, 'from' => '2031-12-05']) && $found(['agency_id' => $uuid()]) === [], 'Filters');

// Isolation and permissions.
check($as($branchA, fn () => $found([])) !== [] && ! in_array($card['id'], $as($branchA, fn () => $found([])), true) && $as($branchB, fn () => $found([])) === [$card['id']], 'A branch sees its own boxes');
fails(fn () => $as($branchA, fn () => $found(['branch_id' => 'branch-b'])), AccessDenied::class);
fails(fn () => $as($branchA, fn () => $receive(['branchId' => 'branch-b'])), AccessDenied::class);
foreach ([fn () => $receipts->find($card['id']), fn () => $takeBack($card['id'])] as $foreign) {
    fails(fn () => $as($branchA, $foreign), FinanceNotFound::class);
}
check(! in_array('receipt_reversal', array_map(static fn (array $row): string => $row['kind'], array_filter($as($branchA, fn () => $approvals->list([], 1))['data'], static fn (array $row): bool => $row['subject_id'] === $card['id'])), true)
    && in_array('receipt_reversal', $kinds($branchB), true), 'Nor their approvals');
$ofBranch = $as($branchA, fn () => $receive(['method' => 'cash', 'currency' => 'DOP', 'amount' => '3.00', 'reference' => null]));
$decide($second, $as($branchA, fn () => $takeBack($ofBranch['id']))['id'], true);
check($as($branchA, fn () => $receipts->find($ofBranch['id']))['status'] === 'reversed', 'A branch receives and asks to reverse in its own boxes');
foreach ([fn () => $receipts->find($paid), fn () => $takeBack($cash['id']), fn () => $receive(['currency' => 'DOP'])] as $foreign) {
    fails(fn () => $as($member(OTHER_OPERATOR), $foreign), FinanceNotFound::class);
}
check($as($member(OTHER_OPERATOR), fn () => $found([])) === [], 'Another operator sees nothing');
foreach ([['finance.view'], ['finance.view', 'finance.receivable', 'finance.invoice', 'finance.refund']] as $capabilities) {
    foreach ([fn () => $receive(['currency' => 'DOP']), fn () => $takeBack($cash['id'])] as $write) {
        fails(fn () => $as($member(OPERATOR, null, $capabilities), $write), AccessDenied::class);
    }
}
foreach ([fn () => $found([]), fn () => $receipts->find($paid)] as $read) {
    fails(fn () => $as($member(OPERATOR, null, ['reservations.view']), $read), AccessDenied::class);
}
check(preg_match('/NOTA-INTERNA|8095550199|privado@/i', json_encode($receipts->list([], 1), JSON_THROW_ON_ERROR)) === 0, 'Neither contact nor internal notes');
