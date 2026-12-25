<?php

declare(strict_types=1);

use Apollo\Finance\Application\CashClosings;
use Apollo\Finance\Application\CashDifference;
use Apollo\Finance\Application\CashReopening;
use Apollo\Finance\Application\DepositReversal;
use Apollo\Finance\Application\Deposits;
use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\FinanceNotFound;
use Apollo\Finance\Application\Treasury;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\CashCount;
use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\DepositDraft;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Finance\Domain\TreasuryBox;
use Apollo\Identity\Contracts\AccessDenied;
use Illuminate\Support\Facades\DB;

// Cash boxes of the branch B, with the money and the helpers of receipts.php. The ones of the branch A stay open for what comes later.

$deposits = $app->make(Deposits::class);
$closings = $app->make(CashClosings::class);
$treasury = $app->make(Treasury::class);
$clock->day = '2031-12-20';
$deposit = static fn (array $change = [], ?string $id = null): array => $deposits->register($id ?? $uuid(), new DepositDraft(...[...['branchId' => 'branch-b', 'currency' => 'DOP', 'amount' => '40.00', 'reference' => 'Volante 7'],
    ...$change, 'date' => BusinessDate::on($change['date'] ?? '2031-12-10')]));
$count = static fn (string $date, string $amount, string $branch = 'branch-b', string $currency = 'DOP', ?string $id = null): array => $closings->close($id ?? $uuid(),
    new CashCount($branch, $currency, BusinessDate::on($date), $amount));
$explain = static fn (string $id, string $reason = 'Motivo', int $revision = 1): array => $closings->requestAdjustment($uuid(), $id, $revision, $reason);
$cashIn = static fn (string $amount, string $date, array $change = []): array => $receive([...['method' => 'cash', 'currency' => 'DOP', 'amount' => $amount, 'reference' => null, 'branchId' => 'branch-b', 'date' => $date], ...$change]);
$codeOfRefusal = static function (callable $attempt): string {
    try {
        $attempt();
    } catch (FinanceConflict $conflict) {
        return $conflict->errorCode;
    }

    return 'accepted';
};
$tables = ['apollo_finance_deposits', 'apollo_finance_deposit_reversals', 'apollo_finance_cash_closings', 'apollo_finance_cash_reopenings', 'apollo_finance_cash_adjustments', 'apollo_finance_approvals'];
$treasuryState = static fn (): array => [$ledgerState(), array_map(static fn (string $table): int => DB::table($table)->count(), $tables)];
$inBox = static fn (string $role = 'cash_dop'): string => $balance($role, 'branch-b')['amount'];
$sum = static fn (string ...$amounts): string => Cents::format(array_sum(array_map(Cents::signed(...), $amounts)));

// A deposit is one entry from the cash box to the bank of the branch.
$opening = $inBox();
$bank = $inBox('bank_dop');
$cashIn('100.00', '2031-12-10');
$first = $uuid();
$deposited = $deposit([], $first);
check($deposited['status'] === 'registered' && $deposited['revision'] === 1 && $deposited['amount'] === '40.00' && $deposited['rate'] === null && $deposited['reference'] === 'Volante 7' && ! array_key_exists('reversal', $deposited)
    && $linesOf($deposited['entry_id']) === [['bank_dop', '40.00', '0.00', '40.00'], ['cash_dop', '0.00', '40.00', '-40.00']], 'Deposit: '.json_encode($deposited));
check($inBox() === $sum($opening, '60.00') && $inBox('bank_dop') === $sum($bank, '40.00'), 'The money changes place');
$state = $treasuryState();
check($deposit([], $first) == $deposited && $treasuryState() === $state, 'A retry deposits nothing else');
fails(fn () => $deposit(['amount' => '41.00'], $first), FinanceConflict::class);

// Never more than what the box had, on that day and on every later one.
$clock->day = '2031-12-21';
$cashIn('30.00', '2031-12-15');
$limit = $sum($opening, '60.00');
foreach ([[['amount' => $sum($limit, '0.01')], 'cash_insufficient'], [['amount'   => $sum($limit, '30.01'), 'date' => '2031-12-15'], 'cash_insufficient'], [['date' => '2031-02-01'], 'period_not_open'],
    [['currency' => 'USD', 'date' => '2031-12-04'], 'rate_missing'], [['branchId' => 'branch-z'], 'conflict']] as [$change, $code]) {
    check($codeOfRefusal(fn () => $deposit($change)) === $code, $code);
}
fails(fn () => $deposit(['date' => '2031-12-22']), InvalidArgumentException::class);
$deposit(['amount' => $sum($limit, '10.00'), 'date' => '2031-12-15']);
check($codeOfRefusal(fn () => $deposit(['amount' => '20.01'])) === 'cash_insufficient' && $inBox() === '20.00', 'What left later is no longer there before');
$state = $treasuryState();
check($codeOfRefusal(fn () => $deposit(['amount' => '1000.00'])) === 'cash_insufficient' && $treasuryState() === $state, 'A refused deposit leaves nothing behind');
check($contend('deposit', ['id' => $uuid(), 'date' => '2031-12-15', 'amount' => '15.00', 'today' => '2031-12-21'], fn () => $deposit(['date' => '2031-12-15', 'amount' => '15.00']), 'advisory') === ['conflict' => true]
    && $inBox() === '5.00', 'Two deposits cannot take the same money');
$equal = $uuid();
check($contend('deposit', ['id' => $equal, 'date' => '2031-12-15', 'amount' => '5.00', 'today' => '2031-12-21'], fn () => $deposit(['date' => '2031-12-15', 'amount' => '5.00', 'reference' => 'Volante'], $equal), 'advisory')['id'] === $equal
    && $inBox() === '0.00', 'Two equal requests deposit once');

// In dollars, at the rate of its day in both accounts.
$cashIn('10.00', '2031-12-05', ['currency' => 'USD']);
$dollars = $deposit(['currency' => 'USD', 'amount' => '10.00', 'date' => '2031-12-05']);
check($dollars['rate'] === '70.00000000' && $linesOf($dollars['entry_id']) === [['bank_usd', '700.00', '0.00', '10.00'], ['cash_usd', '0.00', '700.00', '-10.00']], 'Dollars: '.json_encode($dollars));

// A second person returns it to the box with another entry of the day.
$undoDeposit = static fn (string $id, int $revision = 1): array => $deposits->requestReversal($uuid(), $id, $revision, 'El banco lo rechazó');
$clock->day = '2031-12-16';
$asked = $undoDeposit($first);
check($asked['kind'] === DepositReversal::KIND && $asked['subject'] === 'Reversar el depósito '.$deposited['number'].' · DOP 40.00 · branch-b', $asked['subject']);
$waiting = $deposits->find($first);
check($waiting['status'] === 'registered' && $waiting['reversal']['status'] === 'pending' && $waiting['reversal']['reason'] === 'El banco lo rechazó' && $waiting['reversal']['entry_id'] === null && $waiting['registered_by_name'] === 'Synthetic finance actor', 'Asking changes nothing');
fails(fn () => $undoDeposit($first), FinanceConflict::class);
fails(fn () => $decide($member(OPERATOR, null, $all, $uuid()), $asked['id'], true), AccessDenied::class);
$decide($second, $asked['id'], false);
check($deposits->find($first)['reversal']['status'] === 'rejected', 'Rejected');
$asked = $undoDeposit($first);
$rival = $contend('decide', ['id' => $asked['id'], 'decider' => $colleague, 'today' => '2031-12-16'], fn () => $decide($second, $asked['id'], true), 'transactionid');
$undone = $deposits->find($first);
check($rival === ['conflict' => true] && $undone['status'] === 'reversed' && $undone['revision'] === 2 && $undone['reversal']['status'] === 'approved' && $undone['reversal']['entry_date'] === '2031-12-16'
    && $undone['reversal']['decided_by_name'] === 'Synthetic second person' && $linesOf($undone['reversal']['entry_id']) === [['cash_dop', '40.00', '0.00', '40.00'], ['bank_dop', '0.00', '40.00', '-40.00']] && $inBox() === '40.00', 'Reversed once: '.json_encode($undone));
foreach ([1, 2] as $revision) {
    fails(fn () => $undoDeposit($first, $revision), FinanceConflict::class);
}

// Closing: what is expected is only known afterwards, and a count that is not valid says nothing and saves nothing.
$clock->day = '2031-12-18';
$state = $treasuryState();
fails(fn () => $count('2031-12-16', '-1.00'), InvalidArgumentException::class);
fails(fn () => $count('2031-12-19', '40.00'), InvalidArgumentException::class);
fails(fn () => $count('2031-12-16', '40.00', branch: 'branch-z'), FinanceConflict::class);
check($treasuryState() === $state, 'Nothing is saved');
$boxOf = static fn (string $currency = 'DOP', string $type = 'cash'): array => array_values(array_filter($treasury->boxes(), static fn (array $box): bool => [$box['branch_id'], $box['type'], $box['currency']] === ['branch-b', $type, $currency]))[0];
check([$boxOf()['balance'], $boxOf()['balance_date']] === [null, null] && $boxOf(type: 'bank') === ['branch_id' => 'branch-b', 'type' => 'bank', 'currency' => 'DOP', 'balance_date' => '2031-12-18', 'balance' => $inBox('bank_dop')], 'A box that was never closed does not tell its balance: '.json_encode($treasury->boxes()));
foreach ([[], ['from' => '2031-12-01'], ['from' => '2031-12-10', 'to' => '2031-12-15']] as $dates) {
    foreach ([1, 2] as $page) {
        check($treasury->movements(new TreasuryBox('branch-b', 'cash', 'DOP'), $dates, $page) === ['data' => [], 'page' => $page, 'has_more' => false], 'Nor what moved it');
    }
}
check($treasury->movements(new TreasuryBox('branch-b', 'bank', 'DOP'), [], 1)['data'] !== [], 'A bank does');
$exact = $uuid();
$closed = $count('2031-12-15', '0.00', id: $exact);
check([$closed['status'], $closed['revision'], $closed['counted_amount'], $closed['expected_amount'], $closed['difference_amount'], $closed['difference_status']] === ['closed', 1, '0.00', '0.00', '0.00', 'none']
    && ! array_key_exists('adjustment', $closed) && $closings->find($exact)['adjustment'] === null && $closings->find($exact)['closed_by_name'] === 'Synthetic finance actor', 'Exact: '.json_encode($closed));
$state = $treasuryState();
check($count('2031-12-15', '0.00', id: $exact) == $closed && $treasuryState() === $state, 'A retry closes nothing else');
fails(fn () => $count('2031-12-15', '1.00', id: $exact), FinanceConflict::class);
fails(fn () => $explain($exact), FinanceConflict::class);
foreach ([fn () => $count('2031-12-15', '0.00'), fn () => $count('2031-12-14', '0.00'), fn () => $cashIn('1.00', '2031-12-15'), fn () => $cashIn('1.00', '2031-12-10'), fn () => $deposit(['amount' => '1.00', 'date' => '2031-12-15'])] as $late) {
    check($codeOfRefusal($late) === 'cash_day_closed', 'Nothing enters a day that was counted, nor an earlier one');
}
check($treasuryState() === $state, 'And it leaves nothing behind');
$receive(['currency' => 'DOP', 'amount' => '2.00', 'branchId' => 'branch-b', 'date' => '2031-12-15']);
check($count('2031-12-05', '0.00', currency: 'USD')['difference_amount'] === '0.00', 'The bank and the other currency go apart');

// The first count is saved as it is. Its difference waits for a reason, then for a second person, and enters the day that was counted.
$requests = DB::table('apollo_finance_approvals')->count();
$short = $count('2031-12-17', '35.00');
$found = $closings->find($short['id']);
check([$short['expected_amount'], $short['difference_amount'], $short['difference_status'], $found['difference_status'], $found['adjustment'], $inBox()] === ['40.00', '-5.00', 'unexplained', 'unexplained', null, '40.00']
    && DB::table('apollo_finance_approvals')->count() === $requests, 'Nothing is posted nor asked on its own: '.json_encode($found));
check($codeOfRefusal(fn () => $count('2031-12-17', '40.00')) === 'cash_day_closed' && $codeOfRefusal(fn () => $count('2031-12-17', '35.00')) === 'cash_day_closed', 'Nobody counts again until it is right');
fails(fn () => $explain($short['id'], ' '), InvalidArgumentException::class);
fails(fn () => $explain($short['id'], revision: 2), FinanceConflict::class);
fails(fn () => $explain($uuid()), FinanceNotFound::class);
$asking = $uuid();
$asked = $closings->requestAdjustment($asking, $short['id'], 1, 'Faltan cinco');
$state = $treasuryState();
check($closings->requestAdjustment($asking, $short['id'], 1, 'Faltan cinco') == $asked && $treasuryState() === $state, 'A retry asks for nothing else');
fails(fn () => $explain($short['id']), FinanceConflict::class);
check($treasuryState() === $state && $closings->find($short['id'])['difference_status'] === 'pending', 'One at a time');
$decide($second, $asked['id'], false);
$refused = $closings->find($short['id']);
check([$refused['difference_status'], $refused['adjustment']['reason'], $closings->list(['from' => '2031-12-17', 'currency' => 'DOP'], 1)['data'][0]['difference_status'], $inBox()] === ['rejected', 'Faltan cinco', 'rejected', '40.00'], 'It can be explained again');
$rival = $contend('explain', ['id' => $uuid(), 'closing' => $short['id'], 'today' => '2031-12-18'], fn () => $explain($short['id'], 'Faltan cinco pesos'), 'advisory');
$adjusting = $closings->find($short['id'])['adjustment'];
check($rival === ['conflict' => true] && [$adjusting['status'], $adjusting['reason'], $adjusting['entry_id'], $inBox()] === ['pending', 'Faltan cinco pesos', null, '40.00']
    && DB::table('apollo_finance_approvals')->where('subject_id', $short['id'])->count() === 2, 'Two explanations at once leave one: '.json_encode($adjusting));
$subjects = array_column($approvals->list(['status' => 'pending'], 1)['data'], 'subject', 'id');
check($subjects[$adjusting['approval_id']] === 'Faltante de caja · DOP 5.00 · branch-b · 2031-12-17', $subjects[$adjusting['approval_id']] ?? 'none');
fails(fn () => $decide($member(OPERATOR, null, $all, $uuid()), $adjusting['approval_id'], true), AccessDenied::class);
$frozen(function () use ($post, $uuid, $short): void {
    $post->post($uuid(), new EntryDraft('cash_dop', BusinessDate::on('2031-12-17'), 'DOP', 'Sin aprobar', [EntryLine::debit('cash_difference', '5.00', 'A'), EntryLine::credit('cash_dop', '5.00', 'A')], 'branch-b'), $short['id']);
    DB::statement('SET CONSTRAINTS ALL IMMEDIATE');
});
$decide($second, $adjusting['approval_id'], true);
$adjusted = $closings->find($short['id'])['adjustment'];
fails(fn () => $explain($short['id']), FinanceConflict::class);
check($closings->find($short['id'])['difference_status'] === 'approved' && $adjusted['status'] === 'approved' && $adjusted['entry_date'] === '2031-12-17' && $linesOf($adjusted['entry_id']) === [['cash_difference', '5.00', '0.00', '5.00'], ['cash_dop', '0.00', '5.00', '-5.00']]
    && $inBox() === '35.00' && $boxOf() === ['branch_id' => 'branch-b', 'type' => 'cash', 'currency' => 'DOP', 'balance_date' => '2031-12-17', 'balance' => '35.00'], 'The box has what was counted: '.json_encode($adjusted));

// A later count already includes an earlier difference, so only the last one can be posted.
$over = $count('2031-12-18', '37.00');
$overAsked = $explain($over['id'], 'Sobran dos pesos');
$clock->day = '2031-12-20';
$again = $count('2031-12-19', '37.00');
$againAsked = $explain($again['id'], 'Siguen sobrando');
check($again['difference_amount'] === '2.00', 'It is still there');
$state = $treasuryState();
fails(fn () => $decide($second, $overAsked['id'], true), FinanceConflict::class);
fails(fn () => $closings->requestReopening($uuid(), $over['id'], 1, 'Motivo'), FinanceConflict::class);
check($treasuryState() === $state, 'It would count twice');
$decide($second, $overAsked['id'], false);
fails(fn () => $explain($over['id']), FinanceConflict::class);

// Reopening needs a second person and keeps the closing.
$reopening = $closings->requestReopening($uuid(), $again['id'], 1, 'Faltó un cobro');
check($reopening['kind'] === CashReopening::KIND && $reopening['subject'] === 'Reabrir la caja DOP · branch-b · 2031-12-19' && $codeOfRefusal(fn () => $cashIn('2.00', '2031-12-19')) === 'cash_day_closed', 'It stays closed while it waits');
fails(fn () => $decide($member(OPERATOR, null, $all, $uuid()), $reopening['id'], true), AccessDenied::class);
$decide($second, $reopening['id'], true);
$reopened = $closings->find($again['id']);
check([$reopened['status'], $reopened['revision'], $reopened['reopening']['status'], $reopened['reopening']['decided_by_name'], $reopened['counted_amount']] === ['reopened', 2, 'approved', 'Synthetic second person', '37.00'], 'Reopened: '.json_encode($reopened));
fails(fn () => $decide($second, $againAsked['id'], true), FinanceConflict::class);
$decide($second, $againAsked['id'], false);
foreach ([1, 2] as $revision) {
    fails(fn () => $explain($again['id'], revision: $revision), FinanceConflict::class);
}
fails(fn () => $closings->requestReopening($uuid(), $again['id'], 2, 'Motivo'), FinanceConflict::class);
check($codeOfRefusal(fn () => $cashIn('2.00', '2031-12-18')) === 'cash_day_closed', 'The earlier closing still counts');
$cashIn('2.00', '2031-12-19');
$recounted = $count('2031-12-19', '37.00');
check($recounted['difference_amount'] === '0.00' && $codeOfRefusal(fn () => $cashIn('2.00', '2031-12-19')) === 'cash_day_closed' && array_column($closings->list(['branch_id' => 'branch-b', 'from' => '2031-12-19', 'currency' => 'DOP'], 1)['data'], 'status', 'id') == [$recounted['id'] => 'closed', $again['id'] => 'reopened'], 'Counted again in another closing');

// Something left over goes the other way, and a reversal cannot enter a closed day either.
$surplus = $count('2031-12-20', '38.50');
$decide($second, $explain($surplus['id'], 'Sobra')['id'], true);
check($linesOf($closings->find($surplus['id'])['adjustment']['entry_id']) === [['cash_dop', '1.50', '0.00', '1.50'], ['cash_difference', '0.00', '1.50', '-1.50']] && $inBox() === '38.50', 'Left over');
$held = $undoDeposit($equal);
$state = $treasuryState();
check($codeOfRefusal(fn () => $decide($second, $held['id'], true)) === 'cash_day_closed' && $treasuryState() === $state && $deposits->find($equal)['reversal']['status'] === 'pending', 'It waits for a day that is not closed');
$clock->day = '2031-12-21';
$decide($second, $held['id'], true);
check($deposits->find($equal)['status'] === 'reversed' && $inBox() === '43.50', 'The next day it can');

// Whatever door it comes through.
$row = (array) DB::table('apollo_finance_cash_closings')->where('id', $surplus['id'])->first();
foreach ([['closing_date' => '2031-12-20'], ['closing_date' => '2031-12-21', 'expected_amount' => '1.00', 'counted_amount' => '1.00', 'difference_amount' => '0.00'], ['closing_date' => '2031-12-21', 'branch_id' => 'branch-z']] as $change) {
    $frozen(fn () => DB::table('apollo_finance_cash_closings')->insert([...$row, 'id' => $uuid(), ...$change]));
}
$frozen(fn () => DB::table('apollo_finance_cash_reopenings')->insert(['operator_id' => OPERATOR, 'closing_id' => $surplus['id'], 'approval_id' => $reopening['id'], 'reopened_by_user_id' => $colleague, 'reopened_at' => gmdate('c')]));
$row = (array) DB::table('apollo_finance_deposits')->where('id', $dollars['id'])->first();
$frozen(fn () => DB::table('apollo_finance_deposits')->insert([...$row, 'id' => $uuid(), 'entry_id' => $dollars['entry_id'], 'amount' => '9.00']));
foreach (['apollo_finance_cash_closings', 'apollo_finance_cash_reopenings', 'apollo_finance_cash_adjustments', 'apollo_finance_deposits', 'apollo_finance_deposit_reversals'] as $table) {
    $frozen(fn () => DB::table($table)->update(['operator_id' => OPERATOR]));
    $frozen(fn () => DB::table($table)->delete());
}
fails(fn () => $approvals->request($uuid(), CashDifference::KIND, $uuid(), 1, 'Motivo'), FinanceNotFound::class);

// Counting against receiving: whoever arrives first wins and the other sees it.
$clock->day = '2031-12-23';
$contest = ['agency' => $costa, 'branch' => 'branch-b', 'today' => '2031-12-23'];
check($contend('receive', ['id' => $uuid(), 'date' => '2031-12-21', ...$contest], fn () => $count('2031-12-21', '43.50'), 'advisory') === ['conflict' => true] && $inBox() === '43.50', 'No receipt slips into a day being counted');
$tardy = $contend('count', ['id' => $uuid(), 'date' => '2031-12-22', 'amount' => '43.50', 'today' => '2031-12-23'], fn () => $cashIn('9.00', '2031-12-22'), 'advisory');
check([$tardy['expected_amount'], $tardy['difference_amount']] === ['52.50', '-9.00'], 'The count waits for the receipt in progress: '.json_encode($tardy));
// Two counts of one day: only the first one stays, and the other is not told whether it was right.
$state = DB::table('apollo_finance_cash_closings')->count();
check($contend('count', ['id' => $uuid(), 'date' => '2031-12-23', 'amount' => '52.50', 'today' => '2031-12-23'], function () use ($count, &$wrong): void {
    $wrong = $count('2031-12-23', '50.00');
}, 'advisory') === ['conflict' => true] && DB::table('apollo_finance_cash_closings')->count() === $state + 1, 'One closing per day');
check([$wrong['difference_amount'], $wrong['difference_status']] === ['-2.50', 'unexplained'] && $codeOfRefusal(fn () => $count('2031-12-23', '52.50')) === 'cash_day_closed', 'The first count stays, right or wrong');

// Queries.
$box = new TreasuryBox('branch-b', 'cash', 'DOP');
$movements = $treasury->movements($box, ['from' => '2031-12-17', 'to' => '2031-12-20'], 1);
check(array_column($movements['data'], 'amount') === ['1.50', '2.00', '-5.00'] && $movements['data'][2]['entry_id'] === $adjusted['entry_id'] && $movements['data'][1]['label'] === 'Agencia Costa', 'Movements: '.json_encode($movements));
$everything = $treasury->movements($box, [], 1);
check(! $everything['has_more'] && $sum(...array_column($everything['data'], 'amount')) === $inBox(), 'They add up to the balance');

// What enters after the last closed day would tell what the next count expects: it appears once that day is closed, and not if it is reopened.
$pages = static fn (array $dates = []): array => [$treasury->movements($box, $dates, 1), $treasury->movements($box, $dates, 2)];
$known = $pages();
$clock->day = '2031-12-25';
for ($receipt = 0; $receipt < 25; $receipt++) {
    $cashIn('1.00', '2031-12-24');
}
$hides = static fn (array $expected): bool => $pages() === $expected && $pages(['to' => '2031-12-25']) === $expected && $pages(['from' => '2031-12-24'])[0]['data'] === []
    && $pages(['from' => '2031-12-24', 'to' => '2031-12-24'])[0] === ['data' => [], 'page' => 1, 'has_more' => false];
check($hides($known), 'Closed: nothing later than its day');
$christmas = $count('2031-12-24', '77.50');
$cashIn('1.00', '2031-12-25');
$shown = $pages();
check($christmas['difference_amount'] === '0.00' && array_unique(array_column($shown[0]['data'], 'entry_date')) === ['2031-12-24'] && count($shown[0]['data']) === 25 && $shown[0]['has_more']
    && $shown[1]['data'] === $known[0]['data'] && $pages(['from' => '2031-12-25'])[0]['data'] === [] && count($pages(['from' => '2031-12-24'])[0]['data']) === 25, 'What was counted appears, page by page');
$decide($second, $closings->requestReopening($uuid(), $christmas['id'], 1, 'Motivo')['id'], true);
check($hides($known) && $boxOf()['balance_date'] === '2031-12-23', 'Reopened: as the earlier closing left it');
$foundDeposits = static fn (array $filters): array => array_column($deposits->list($filters, 1)['data'], 'id');
check($foundDeposits(['currency' => 'USD']) === [$dollars['id']] && array_diff([$first, $equal], $foundDeposits(['status' => 'reversed'])) === [] && count($foundDeposits(['status' => 'reversed'])) === 2
    && $foundDeposits(['from' => '2031-12-05', 'to' => '2031-12-05']) === [$dollars['id']] && $foundDeposits(['branch_id' => 'branch-a']) === [], 'Deposits by currency, status, day and branch');
check(array_column($closings->list(['status' => 'reopened'], 1)['data'], 'id') === [$christmas['id'], $again['id']], 'Closings by status');

// Isolation and permissions.
check($as($branchA, fn () => [$deposits->list([], 1)['data'], $closings->list([], 1)['data']]) === [[], []] && array_unique(array_column($as($branchA, fn () => $treasury->boxes()), 'branch_id')) === ['branch-a'], 'A branch sees its own boxes');
foreach ([fn () => $deposits->find($first), fn () => $undoDeposit($dollars['id']), fn () => $closings->find($surplus['id']), fn () => $closings->requestReopening($uuid(), $surplus['id'], 1, 'Motivo'), fn () => $explain($surplus['id'])] as $foreign) {
    fails(fn () => $as($branchA, $foreign), FinanceNotFound::class);
    fails(fn () => $as($member(OTHER_OPERATOR), $foreign), FinanceNotFound::class);
}
foreach ([fn () => $deposit(['date' => '2031-12-23']), fn () => $count('2031-12-23', '0.00'), fn () => $treasury->movements($box, [], 1), fn () => $deposits->list(['branch_id' => 'branch-b'], 1), fn () => $closings->list(['branch_id' => 'branch-b'], 1)] as $foreign) {
    fails(fn () => $as($branchA, $foreign), AccessDenied::class);
}
$mine = [DepositReversal::KIND, CashDifference::KIND, CashReopening::KIND];
check(array_intersect($mine, $kinds($branchA)) === [] && array_diff($mine, $kinds($branchB)) === [], 'Each branch, its requests');
check($as($member(OTHER_OPERATOR), fn () => [$deposits->list([], 1)['data'], $closings->list([], 1)['data'], $treasury->movements($box, [], 1)['data']]) === [[], [], []] && ! in_array('branch-b', array_column($as($member(OTHER_OPERATOR), fn () => $treasury->boxes()), 'branch_id'), true), 'Another operator sees nothing');
foreach ([['finance.view'], ['finance.view', 'finance.receivable', 'finance.invoice', 'finance.refund']] as $capabilities) {
    foreach ([fn () => $deposit(), fn () => $undoDeposit($dollars['id']), fn () => $count('2031-12-23', '0.00'), fn () => $closings->requestReopening($uuid(), $surplus['id'], 1, 'Motivo'), fn () => $explain($surplus['id'])] as $write) {
        fails(fn () => $as($member(OPERATOR, null, $capabilities), $write), AccessDenied::class);
    }
}
foreach ([fn () => $deposits->list([], 1), fn () => $deposits->find($first), fn () => $closings->list([], 1), fn () => $closings->find($surplus['id']), fn () => $treasury->boxes(), fn () => $treasury->movements($box, [], 1)] as $read) {
    fails(fn () => $as($member(OPERATOR, null, ['reservations.view']), $read), AccessDenied::class);
}
$clock->day = '2031-12-05';
