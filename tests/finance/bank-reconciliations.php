<?php

declare(strict_types=1);

use Apollo\Finance\Application\BankReconciliations;
use Apollo\Finance\Application\BankReopening;
use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\FinanceNotFound;
use Apollo\Finance\Domain\BankStatement;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\ExchangeRate;
use Apollo\Finance\Domain\TreasuryBox;
use Apollo\Identity\Contracts\AccessDenied;
use Illuminate\Support\Facades\DB;
use Symfony\Component\Process\Process;

// The bank in dollars of the branch B, that nobody has used but treasury.php: one deposit of 10.00 on 5 December 2031.

$sheets = $app->make(BankReconciliations::class);
$openSheet = static fn (string $date, string $balance, array $change = [], ?string $id = null): array => $sheets->open($id ?? $uuid(), new TreasuryBox($change['branchId'] ?? 'branch-b', 'bank', $change['currency'] ?? 'DOP'),
    new BankStatement(BusinessDate::on($date), $balance));
$usd = ['currency' => 'USD'];
$dollarBank = new TreasuryBox('branch-b', 'bank', 'USD');
$revise = static fn (array $sheet, array $changes = [], array $mark = [], array $unmark = []): array => $sheets->revise($uuid(), $sheet['id'], $sheet['revision'], $changes, $mark, $unmark);
$close = static fn (array $sheet, ?string $id = null): array => $sheets->close($id ?? $uuid(), $sheet['id'], $sheet['revision']);
$figures = static fn (array $sheet): array => array_values(array_intersect_key($sheet, array_flip(['book_balance', 'marked_amount', 'in_transit_amount', 'items_amount', 'unexplained_amount'])));
$bankIn = static fn (string $amount, string $date): array => $receive(['currency' => 'USD', 'amount' => $amount, 'branchId' => 'branch-b', 'date' => $date]);
$bankIds = static fn (string $id, string $state): array => array_column($sheets->movements($id, $state, 1)['data'], 'entry_id');
$sheetState = static fn (): array => [$ledgerState(), DB::table('apollo_finance_bank_reconciliations')->orderBy('id')->get()->toJson()];
foreach (['2031-12-08', '2031-12-12', '2031-12-15'] as $day) {
    $rateOfDay = $rates->propose($uuid(), BusinessDate::on($day), new ExchangeRate('70'));
    $rates->approve($uuid(), $rateOfDay['id'], 1);
}
$clock->day = '2031-12-16';
$received20 = $bankIn('20.00', '2031-12-08');
$received5 = $bankIn('5.00', '2031-12-12');
check($balance('bank_usd', 'branch-b')['amount'] === '35.00', 'The bank of these tests: '.json_encode($balance('bank_usd', 'branch-b')));

// Opened by hand: everything is in transit until somebody marks it.
$opened = $uuid();
$sheet = $openSheet('2031-12-12', '27.00', $usd, $opened);
check([$sheet['status'], $sheet['revision'], $sheet['in_transit_count'], $sheet['marked_count'], $sheet['items'], $sheet['closed_at']] === ['open', 1, 3, 0, [], null] && $figures($sheet) === ['35.00', '0.00', '35.00', '0.00', '27.00'], 'Opened: '.json_encode($sheet));
$state = $sheetState();
check($openSheet('2031-12-12', '27.00', $usd, $opened) == $sheet && $sheetState() === $state, 'A retry opens nothing else');
fails(fn () => $openSheet('2031-12-12', '28.00', $usd, $opened), FinanceConflict::class);
fails(fn () => $openSheet('2031-12-13', '1.00', $usd), FinanceConflict::class); // One at a time.
fails(fn () => $openSheet('2031-12-17', '1.00'), InvalidArgumentException::class);
fails(fn () => $openSheet('2031-12-12', '1.00', ['branchId' => 'branch-z']), FinanceConflict::class);

// Marking and noting do not touch the ledger.
$ledger = [DB::table('accounts_account_moves')->count(), DB::table('accounts_account_move_lines')->count(), DB::table('apollo_finance_entries')->count()];
$sheet = $revise($sheet, mark: [$dollars['entry_id'], $received20['entry_id']]);
check($sheet['revision'] === 2 && $figures($sheet) === ['35.00', '30.00', '5.00', '0.00', '-3.00'] && $bankIds($opened, 'in_transit') === [$received5['entry_id']], 'Marked: '.json_encode($sheet));
try {
    $close($sheet);
    check(false, 'It must stay open');
} catch (FinanceConflict $conflict) {
    check($conflict->errorCode === 'not_reconciled' && $sheets->find($opened)['status'] === 'open', 'A difference keeps it open');
}
$noted = [['amount' => '-4.00', 'reason' => 'Comisión'], ['amount' => '1.00', 'reason' => 'Dinero sin cobro registrado']];
$sheet = $revise($sheet, ['items' => $noted]);
check($sheet['items'] === $noted && $figures($sheet) === ['35.00', '30.00', '5.00', '-3.00', '0.00'] && [DB::table('accounts_account_moves')->count(), DB::table('accounts_account_move_lines')->count(), DB::table('apollo_finance_entries')->count()] === $ledger, 'Notes are only notes');
$state = $sheetState();
$otherBank = $treasury->movements(new TreasuryBox('branch-b', 'bank', 'DOP'), [], 1)['data'][0]['entry_id'];
foreach ([[[], [$otherBank]], [[], [$uuid()]], [['statement_date' => '2031-12-07'], []]] as [$changes, $mark]) {
    fails(fn () => $revise($sheet, $changes, $mark), FinanceConflict::class);
}
fails(fn () => $revise($sheet), InvalidArgumentException::class);
fails(fn () => $sheets->revise($uuid(), $opened, 1, ['statement_balance' => '1.00'], [], []), FinanceConflict::class);
check($sheetState() === $state, 'And a refused change leaves nothing behind');

// It closes once, also with two processes, and against somebody who is changing it.
$rival = $contend('mark', ['id' => $uuid(), 'reconciliation' => $opened, 'revision' => 3, 'entry' => $dollars['entry_id'], 'today' => '2031-12-16'], function () use ($close, $sheet, &$first12): void {
    $first12 = $close($sheet);
}, 'advisory');
check($rival === ['conflict' => true] && $first12['status'] === 'closed' && $first12['revision'] === 4 && $figures($first12) === ['35.00', '30.00', '5.00', '-3.00', '0.00'] && $sheets->find($opened)['closed_by_name'] === 'Synthetic finance actor', 'Closed: '.json_encode($first12));
fails(fn () => $revise($first12, ['statement_balance' => '1.00']), FinanceConflict::class);
fails(fn () => $sheets->discard($uuid(), $opened, 4), FinanceConflict::class);
fails(fn () => $openSheet('2031-12-12', '1.00', $usd), FinanceConflict::class);

// A reversal or a late receipt afterwards changes neither the closed one nor what was in transit in it.
$clock->day = '2031-12-15';
$decide($second, $takeBack($received20['id'])['id'], true);
$tardyReceipt = $bankIn('2.00', '2031-12-08');
check($figures($sheets->find($opened)) === $figures($first12) && $bankIds($opened, 'in_transit') === [$received5['entry_id']], 'As it was when it was closed');
$next = $openSheet('2031-12-15', '7.00', $usd);
$reversalEntry = $receipts->find($received20['id'])['reversal']['entry_id'];
check($next['items'] === $noted && $figures($next) === ['17.00', '0.00', '-13.00', '-3.00', '-20.00'] && array_diff([$received5['entry_id'], $tardyReceipt['entry_id'], $reversalEntry], $bankIds($next['id'], 'in_transit')) === [], 'The next one starts with what was not explained in the ledger: '.json_encode($next));
fails(fn () => $revise($next, mark: [$dollars['entry_id']]), FinanceConflict::class); // Already in a closed one.
fails(fn () => $revise($next, ['statement_date' => '2031-12-12']), FinanceConflict::class);

// Closing against a reversal: whoever arrives first wins and the other sees the result.
$next = $revise($next, ['statement_balance' => '14.00'], [$received5['entry_id'], $tardyReceipt['entry_id']]);
check($figures($next) === ['17.00', '7.00', '-20.00', '-3.00', '-20.00'], 'The reversal is not in the statement yet: '.json_encode($next));
$next = $revise($next, ['statement_balance' => '34.00']);
$asked = $takeBack($received5['id']);
$rival = $contend('decide', ['id' => $asked['id'], 'decider' => $colleague, 'today' => '2031-12-15'], function () use ($close, $next, &$second15): void {
    $second15 = $close($next);
}, 'advisory');
check(! isset($rival['conflict']) && $second15['book_balance'] === '17.00' && $sheets->find($next['id'])['book_balance'] === '17.00' && $balance('bank_usd', 'branch-b')['amount'] === '12.00', 'The reversal waits and stays out of it');

// Reopening needs a second person, only the last one admits it, and the log keeps how it was closed.
fails(fn () => $sheets->requestReopening($uuid(), $opened, 4, 'Motivo'), FinanceConflict::class);
$asked = $sheets->requestReopening($uuid(), $next['id'], $second15['revision'], 'Se marcó de más');
check($asked['kind'] === BankReopening::KIND && $asked['subject'] === 'Reabrir la conciliación del banco USD · branch-b · 2031-12-15', $asked['subject']);
fails(fn () => $decide($member(OPERATOR, null, $all, $uuid()), $asked['id'], true), AccessDenied::class);
$clock->day = '2031-12-16';
$another = $openSheet('2031-12-16', '0.00', $usd);
$state = $sheetState();
fails(fn () => $decide($second, $asked['id'], true), FinanceConflict::class);
check($sheetState() === $state, 'It waits while the bank has another one open');
check($sheets->discard($uuid(), $another['id'], 1)['status'] === 'discarded', 'Discarded');
$decide($second, $asked['id'], true);
$reopened = $sheets->find($next['id']);
check([$reopened['status'], $reopened['closed_at'], $reopened['marked_count'], $reopened['reopening']['status'], $reopened['reopening']['decided_by_name']] === ['open', null, 2, 'approved', 'Synthetic second person'] && $reopened['book_balance'] === '12.00', 'Open again, with what the ledger says now: '.json_encode($reopened));
$logged = DB::table('apollo_finance_operations')->where('operator_id', OPERATOR)->where('entity', BankReopening::ENTITY)->where('entity_id', $next['id'])->orderBy('revision')->pluck('action')->all();
check($logged === ['opened', 'revised', 'revised', 'closed', 'reopened'], 'Its history: '.json_encode($logged));

// Against the closing of the month: neither waits for the other, and a closed month can still be reconciled.
$december = $periods->list(['status' => 'open'], 1)['data'];
$december = $december[array_search('2031-12', array_column($december, 'month'), true)];
check($figures($reopened) === ['12.00', '7.00', '-25.00', '-3.00', '0.00'], 'The late reversal is in transit, so it still matches: '.json_encode($figures($reopened)));
DB::transaction(function () use ($periods, $uuid, $december, $reopened, &$parallelClose, $user): void {
    $periods->close($uuid(), $december['id'], $december['revision']);
    $connection = 'apollo-finance-match-'.$uuid();
    $process = new Process([PHP_BINARY, __DIR__.'/integration.php', 'match'], input: json_encode(['id' => $uuid(), 'reconciliation' => $reopened['id'], 'revision' => $reopened['revision'], 'today' => '2031-12-16', 'user' => $user, 'connection' => $connection], JSON_THROW_ON_ERROR), timeout: 55);
    $parallelClose = json_decode($process->mustRun()->getOutput(), true, flags: JSON_THROW_ON_ERROR);
});
check(($parallelClose['status'] ?? null) === 'closed', 'It closes while the month is being closed: '.json_encode($parallelClose));
$december = $periods->list([], 1)['data'];
$december = $december[array_search('2031-12', array_column($december, 'month'), true)];
$decide($second, $reopen($december['id'], $december['revision'])['id'], true);

// Whatever door it comes through.
$table = static fn () => DB::table('apollo_finance_bank_reconciliations')->where('id', $next['id']);
$revision = $sheets->find($next['id'])['revision'];
foreach ([['status' => 'open', 'closed_by_user_id' => null, 'closed_at' => null, 'book_balance' => null, 'transit_ids' => null], ['statement_balance' => '1.00'], ['branch_id' => 'branch-a'], ['status' => 'discarded', 'closed_by_user_id' => null, 'closed_at' => null, 'book_balance' => null, 'transit_ids' => null]] as $change) {
    $frozen(fn () => $table()->update([...$change, 'revision' => $revision + 1]));
}
$frozen(fn () => $table()->delete());
$row = (array) $table()->first();
$frozen(fn () => DB::table('apollo_finance_bank_reconciliations')->insert([...$row, 'id' => $uuid(), 'statement_date' => '2031-12-16', 'revision' => 1]));
$loose = $openSheet('2031-12-16', '5.00', $usd);
$frozen(fn () => DB::table('apollo_finance_bank_reconciliations')->where('id', $loose['id'])->update(['status' => 'closed', 'closed_by_user_id' => $user, 'closed_at' => gmdate('c'), 'book_balance' => '12.00', 'transit_ids' => '{}', 'revision' => 2]));
$sheets->discard($uuid(), $loose['id'], 1);
fails(fn () => $approvals->request($uuid(), BankReopening::KIND, $uuid(), 1, 'Motivo'), FinanceNotFound::class);

// Queries, isolation and permissions.
$listed = static fn (array $filters): array => array_column($sheets->list($filters, 1)['data'], 'id');
check($listed(['status' => 'closed', 'currency' => 'USD', 'branch_id' => 'branch-b']) === [$next['id'], $opened] && $listed(['to' => '2031-12-12']) === [$opened] && count($listed(['status' => 'discarded'])) === 2 && $listed(['status' => 'open']) === [], 'Filters');
check($as($branchA, fn () => $listed([])) === [] && $as($member(OTHER_OPERATOR), fn () => $listed([])) === [], 'Each one, its banks');
foreach ([fn () => $sheets->find($opened), fn () => $sheets->movements($opened, 'marked', 1), fn () => $revise($first12, ['statement_balance' => '1.00']), fn () => $close($first12), fn () => $sheets->discard($uuid(), $opened, 4), fn () => $sheets->requestReopening($uuid(), $opened, 4, 'Motivo')] as $foreign) {
    fails(fn () => $as($branchA, $foreign), FinanceNotFound::class);
    fails(fn () => $as($member(OTHER_OPERATOR), $foreign), FinanceNotFound::class);
}
foreach ([fn () => $openSheet('2031-12-16', '0.00', $usd), fn () => $listed(['branch_id' => 'branch-b'])] as $foreign) {
    fails(fn () => $as($branchA, $foreign), AccessDenied::class);
}
check(! in_array(BankReopening::KIND, $kinds($branchA), true) && in_array(BankReopening::KIND, $kinds($branchB), true), 'Nor their approvals');
foreach ([['finance.view'], ['finance.view', 'finance.receivable', 'finance.invoice', 'finance.refund']] as $capabilities) {
    foreach ([fn () => $openSheet('2031-12-16', '0.00', $usd), fn () => $revise($first12, ['statement_balance' => '1.00']), fn () => $close($first12), fn () => $sheets->discard($uuid(), $opened, 4), fn () => $sheets->requestReopening($uuid(), $opened, 4, 'Motivo')] as $write) {
        fails(fn () => $as($member(OPERATOR, null, $capabilities), $write), AccessDenied::class);
    }
}
foreach ([fn () => $listed([]), fn () => $sheets->find($opened), fn () => $sheets->movements($opened, 'marked', 1)] as $read) {
    fails(fn () => $as($member(OPERATOR, null, ['reservations.view']), $read), AccessDenied::class);
}
$clock->day = '2031-12-05';
