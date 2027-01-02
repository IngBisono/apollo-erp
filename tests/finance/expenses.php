<?php

declare(strict_types=1);

use Apollo\Finance\Application\Expenses;
use Apollo\Finance\Application\ExpenseVoid;
use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\FinanceNotFound;
use Apollo\Finance\Domain\BankStatement;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\CashCount;
use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\ExpenseDraft;
use Apollo\Finance\Domain\TreasuryBox;
use Apollo\Identity\Contracts\AccessDenied;
use Illuminate\Support\Facades\DB;

// Branch expenses: immediate posting, cash box contention, receipt uniqueness, voiding with second person,
// closed cash/month rules, USD conversion, branch/operator isolation, permissions, income statement and balance.
(static function () use (
    $all,
    $app,
    $approvals,
    $as,
    $balance,
    $branchA,
    $clock,
    $closings,
    $contend,
    $costa,
    $decide,
    $entries,
    $frozen,
    $ledgerState,
    $linesOf,
    $member,
    $receive,
    $reserve,
    $second,
    $sheets,
    $treasury,
    $uuid,
): void {
    $expenses = $app->make(Expenses::class);
    $clock->day = '2031-12-28';

    $makeDraft = static fn (array $change = []): ExpenseDraft => new ExpenseDraft(
        $change['branchId'] ?? 'branch-a',
        $change['method'] ?? 'cash',
        $change['currency'] ?? 'DOP',
        $change['amount'] ?? '10.00',
        BusinessDate::on($change['date'] ?? '2031-12-06'),
        $change['category'] ?? 'fuel',
        array_key_exists('description', $change) ? $change['description'] : null,
        $change['recipient'] ?? 'Chofer de turno',
        $change['reservationId'] ?? null,
        array_key_exists('merchant', $change) ? $change['merchant'] : 'Estación Central',
        array_key_exists('receiptNumber', $change) ? $change['receiptNumber'] : 'FAC-100',
        array_key_exists('noReceiptReason', $change) ? $change['noReceiptReason'] : null,
    );
    $register = static fn (array $change = [], ?string $id = null): array => $expenses->register($id ?? $uuid(), $makeDraft($change));
    $askVoid = static fn (string $id, int $revision = 1, string $reason = 'Error en importe'): array => $expenses->requestVoid($uuid(), $id, $revision, $reason);
    $codeOfRefusal = static function (callable $attempt): string {
        try {
            $attempt();
        } catch (FinanceConflict $conflict) {
            return $conflict->errorCode;
        }

        return 'accepted';
    };
    $expenseTables = ['apollo_finance_expenses', 'apollo_finance_expense_voids', 'apollo_finance_approvals'];
    $expenseState = static fn (): array => [$ledgerState(), array_map(static fn (string $table): int => DB::table($table)->count(), $expenseTables)];
    $sum = static fn (string ...$amounts): string => Cents::format(array_sum(array_map(Cents::signed(...), $amounts)));

    // Fund branch-a cash DOP and USD on 2031-12-05 so we control exact available cash.
    $openingDopA = $balance('cash_dop', 'branch-a')['amount'];
    $receive(['agencyId' => $costa, 'branchId' => 'branch-a', 'method' => 'cash', 'currency' => 'DOP', 'amount' => '500.00', 'reference' => null, 'date' => '2031-12-05']);
    $availableDopA = $sum($openingDopA, '500.00');

    // 1. Registering an expense posts immediately without second-person approval, debiting the category account and crediting the cash box.
    $firstId = $uuid();
    $first = $register(['amount' => '120.00', 'merchant' => 'Estación Alfa', 'receiptNumber' => 'F-001'], $firstId);
    check(
        $first['status'] === 'registered'
            && $first['revision'] === 1
            && $first['without_receipt'] === false
            && $first['category'] === 'fuel'
            && $first['amount'] === '120.00'
            && ! array_key_exists('void', $first)
            && $linesOf($first['entry_id']) === [['expense_fuel', '120.00', '0.00', '120.00'], ['cash_dop', '0.00', '120.00', '-120.00']],
        'Immediate expense posting: '.json_encode($first),
    );
    check($balance('cash_dop', 'branch-a')['amount'] === $sum($availableDopA, '-120.00'), 'Cash box decreased immediately');

    // Idempotent retry with the same operation_id returns the original record and changes nothing; changed intent conflicts.
    $state = $expenseState();
    check($register(['amount' => '120.00', 'merchant' => 'Estación Alfa', 'receiptNumber' => 'F-001'], $firstId) == $first && $expenseState() === $state, 'Sequential retry is idempotent');
    fails(fn () => $register(['amount' => '121.00', 'merchant' => 'Estación Alfa', 'receiptNumber' => 'F-001'], $firstId), FinanceConflict::class);

    // Concurrent retry with the same operation_id registers once.
    $retryId = $uuid();
    $concurrentRetry = $contend('expense', [
        'id' => $retryId, 'date' => '2031-12-06', 'amount' => '10.00', 'merchant' => 'Comercio Retry', 'receipt_number' => 'R-1', 'today' => '2031-12-28',
    ], fn () => $register(['amount' => '10.00', 'merchant' => 'Comercio Retry', 'receiptNumber' => 'R-1'], $retryId), 'advisory');
    check($concurrentRetry['id'] === $retryId && $balance('cash_dop', 'branch-a')['amount'] === $sum($availableDopA, '-130.00'), 'Concurrent retry with same key posts once');

    // 2. Concurrent cash expenses that together exceed the cash box balance: one succeeds, one gets cash_insufficient.
    $leftBeforeContend = $balance('cash_dop', 'branch-a')['amount'];
    $halfPlus = $sum(Cents::format((int) floor(Cents::signed($leftBeforeContend) / 2)), '1.00');
    $contendCash = $contend('expense', [
        'id' => $uuid(), 'date' => '2031-12-06', 'amount' => $halfPlus, 'merchant' => 'Comercio Uno', 'receipt_number' => 'C-1', 'today' => '2031-12-28',
    ], fn () => $register(['amount' => $halfPlus, 'merchant' => 'Comercio Dos', 'receiptNumber' => 'C-2']), 'advisory');
    check($contendCash === ['conflict' => true] && $balance('cash_dop', 'branch-a')['amount'] === $sum($leftBeforeContend, '-'.$halfPlus), 'Two concurrent expenses cannot overdraw cash');

    // 3. Receipt uniqueness (case and spaces ignored) & concurrent duplicate receipt conflict.
    check($codeOfRefusal(fn () => $register(['amount' => '5.00', 'merchant' => ' estación  alfa ', 'receiptNumber' => ' f-0 01 '])) === FinanceConflict::EXPENSE_RECEIPT_REPEATED, 'Duplicate receipt refused ignoring case and spaces');
    $contendReceiptSame = $contend('expense', [
        'id' => $uuid(), 'method' => 'transfer', 'date' => '2031-12-06', 'amount' => '5.00', 'merchant' => 'Lavado Express', 'receipt_number' => 'LE 77', 'today' => '2031-12-28',
    ], fn () => $register(['amount' => '5.00', 'merchant' => 'lavado   express', 'receiptNumber' => 'le77']), 'transactionid');
    check($contendReceiptSame === ['conflict' => true], 'Concurrent duplicate receipt fails with conflict');

    // 4. Closed cash day (branch-b closed through 2031-12-23 in treasury.php after 2031-12-24 reopening), closed/unopened month (2031-02), and missing USD rate (2031-12-04).
    $state = $expenseState();
    foreach ([
        [['branchId' => 'branch-b', 'date' => '2031-12-23', 'amount' => '1.00', 'merchant' => 'M1', 'receiptNumber' => 'N1'], FinanceConflict::CASH_DAY_CLOSED],
        [['date' => '2031-02-10', 'amount' => '1.00', 'merchant' => 'M2', 'receiptNumber' => 'N2'], FinanceConflict::PERIOD_NOT_OPEN],
        [['currency' => 'USD', 'date' => '2031-12-04', 'amount' => '1.00', 'merchant' => 'M3', 'receiptNumber' => 'N3'], FinanceConflict::RATE_MISSING],
        [['branchId' => 'branch-z', 'amount' => '1.00', 'merchant' => 'M4', 'receiptNumber' => 'N4'], 'conflict'],
    ] as [$change, $expectedCode]) {
        check($codeOfRefusal(fn () => $register($change)) === $expectedCode, 'Refusal '.$expectedCode);
    }
    fails(fn () => $register(['date' => '2031-12-29', 'amount' => '1.00', 'merchant' => 'M5', 'receiptNumber' => 'N5']), InvalidArgumentException::class);
    check($expenseState() === $state, 'Refused expenses leave nothing behind');

    // 5. USD expense (both cash and transfer) uses approved rate of its day (2031-12-05 rate is 70.00000000).
    $receive(['agencyId' => $costa, 'branchId' => 'branch-a', 'method' => 'cash', 'currency' => 'USD', 'amount' => '20.00', 'reference' => null, 'date' => '2031-12-05']);
    $usdExpense = $register([
        'method'   => 'cash', 'currency' => 'USD', 'amount' => '10.00', 'date' => '2031-12-05',
        'category' => 'souvenirs', 'merchant' => 'Tienda Isla', 'receiptNumber' => 'TI-01',
    ]);
    check($usdExpense['rate'] === '70.00000000'
        && $linesOf($usdExpense['entry_id']) === [['expense_souvenirs', '700.00', '0.00', '10.00'], ['cash_usd', '0.00', '700.00', '-10.00']],
        'USD cash expense at day rate: '.json_encode($usdExpense));

    // 6. Reservation linking via Reservations published contract (both agency reservation and direct sale), without reading its tables.
    $directRes = $reserve([], ['date' => '2031-01-03', 'currency' => 'DOP', 'amount' => '100.00']);
    $agencyRes = $reserve(['agency_id' => $costa, 'branch_id' => 'branch-a'], ['date' => '2031-01-03', 'currency' => 'DOP', 'amount' => '100.00']);
    $agencyResCode = DB::table('apollo_reservations')->where('id', $agencyRes['reservation'])->value('code');
    $directResCode = DB::table('apollo_reservations')->where('id', $directRes['reservation'])->value('code');
    check($expenses->reservation($agencyResCode)['reservation_id'] === $agencyRes['reservation']
        && $expenses->reservation($directResCode)['reservation_id'] === $directRes['reservation'], 'Looks up both agency and direct reservations');
    fails(fn () => $as($branchA, fn () => $expenses->reservation($directResCode)), FinanceNotFound::class);
    fails(fn () => $as($member(OTHER_OPERATOR), fn () => $expenses->reservation($agencyResCode)), FinanceNotFound::class);
    $resExpense = $as($branchA, fn () => $register([
        'method'        => 'transfer', 'amount' => '25.00', 'category' => 'vehicle_wash',
        'reservationId' => $agencyRes['reservation'], 'merchant' => null, 'receiptNumber' => null, 'noReceiptReason' => 'Lavado rápido en ruta sin factura',
    ]));
    check($resExpense['reservation_id'] === $agencyRes['reservation']
        && $resExpense['reservation_code'] === $agencyResCode
        && $resExpense['without_receipt'] === true
        && $resExpense['no_receipt_reason'] === 'Lavado rápido en ruta sin factura', 'Expense without receipt linked to reservation');
    check($expenses->list(['without_receipt' => 'true', 'branch_id' => 'branch-a'], 1)['data'][0]['id'] === $resExpense['id'], 'Filter without_receipt=true');
    check(! in_array($resExpense['id'], array_column($expenses->list(['without_receipt' => 'false'], 1)['data'], 'id'), true), 'Filter without_receipt=false excludes no-receipt expenses');

    // 7. Voiding: same person denied, rejected keeps expense active & receipt locked, approved reverses entry, returns cash, frees receipt.
    $askingVoid = $askVoid($first['id'], 1, 'Se duplicó el pago');
    check($askingVoid['kind'] === ExpenseVoid::KIND && $askingVoid['subject'] === 'Anular el gasto '.$first['number'].' · DOP 120.00 · branch-a', 'Void request subject');
    fails(fn () => $askVoid($first['id'], 1, 'Otra vez'), FinanceConflict::class);
    fails(fn () => $decide($member(OPERATOR, null, $all, $uuid()), $askingVoid['id'], true), AccessDenied::class);
    fails(fn () => $decide($member(OPERATOR, null, $all, $uuid()), $askingVoid['id'], false), AccessDenied::class);
    $decide($second, $askingVoid['id'], false);
    check($expenses->find($first['id'])['status'] === 'registered' && $expenses->find($first['id'])['void']['status'] === 'rejected', 'Rejected void leaves expense active');
    check($codeOfRefusal(fn () => $register(['amount' => '120.00', 'merchant' => 'Estación Alfa', 'receiptNumber' => 'F-001'])) === FinanceConflict::EXPENSE_RECEIPT_REPEATED, 'Receipt still locked after rejected void');

    // Approve void on USD expense too (verifying original rate 70.00000000 is preserved on a later date!).
    $askUsdVoid = $askVoid($usdExpense['id'], 1, 'Devolución de souvenirs');
    $decide($second, $askUsdVoid['id'], true);
    $voidedUsd = $expenses->find($usdExpense['id']);
    check($voidedUsd['status'] === 'voided'
        && $voidedUsd['revision'] === 2
        && $voidedUsd['void']['status'] === 'approved'
        && $voidedUsd['void']['entry_date'] === '2031-12-28'
        && $entries->find($voidedUsd['void']['entry_id'])['rate'] === '70.00000000'
        && $linesOf($voidedUsd['void']['entry_id']) === [['cash_usd', '700.00', '0.00', '10.00'], ['expense_souvenirs', '0.00', '700.00', '-10.00']],
        'Voided USD expense preserves original rate');
    // Receipt TI-01 is now free for reuse!
    $reusedReceipt = $register([
        'method'   => 'cash', 'currency' => 'USD', 'amount' => '5.00', 'date' => '2031-12-05',
        'category' => 'souvenirs', 'merchant' => 'tienda isla', 'receiptNumber' => 'ti-01',
    ]);
    check($reusedReceipt['status'] === 'registered', 'Freed receipt number can be registered again');

    // Also approve void on first DOP cash expense and verify cash returns to cash box.
    $beforeVoidDop = $balance('cash_dop', 'branch-a')['amount'];
    $askFirstVoid = $askVoid($first['id'], 1, 'Factura errada');
    $decide($second, $askFirstVoid['id'], true);
    check($expenses->find($first['id'])['status'] === 'voided'
        && $balance('cash_dop', 'branch-a')['amount'] === $sum($beforeVoidDop, '120.00'), 'Approved void returns cash to box');
    fails(fn () => $askVoid($first['id'], 1, 'Otra'), FinanceConflict::class);
    fails(fn () => $askVoid($first['id'], 2, 'Otra'), FinanceConflict::class);

    // 8. Every fixed category posts to its own 61xx expense account and appears separately in the Income Statement.
    // Use 2031-12-11 (no other test uses expense_61xx on 2031-12-11).
    $catAmounts = [
        'vehicle_wash' => ['11.00', null],
        'souvenirs'    => ['22.00', null],
        'fuel'         => ['33.00', null],
        'tolls'        => ['44.00', null],
        'parking'      => ['55.00', null],
        'other'        => ['66.00', 'Compra de agua para unidad'],
    ];
    foreach ($catAmounts as $cat => [$amt, $desc]) {
        $register([
            'method'      => 'transfer', 'date' => '2031-12-11', 'category' => $cat, 'amount' => $amt,
            'description' => $desc, 'merchant' => 'Comercio '.$cat, 'receiptNumber' => 'CAT-'.$cat,
        ]);
    }
    $isCategories = $entries->incomeStatement('2031-12-11', '2031-12-11');
    check(
        array_map(static fn (array $acc): array => [$acc['code'], $acc['role'], $acc['amount']], $isCategories['other_expenses']['accounts']) === [
            ['6101', 'expense_vehicle_wash', '11.00'],
            ['6102', 'expense_souvenirs', '22.00'],
            ['6103', 'expense_fuel', '33.00'],
            ['6104', 'expense_tolls', '44.00'],
            ['6105', 'expense_parking', '55.00'],
            ['6106', 'expense_other', '66.00'],
        ] && $isCategories['other_expenses']['subtotal'] === '231.00',
        'Every category appears separately in income statement: '.json_encode($isCategories['other_expenses']),
    );

    // 9. Expenses appear automatically in treasury movements, cash closings, and bank reconciliations!
    // Check bank reconciliation on branch-a bank DOP:
    $bankSheet = $sheets->open($uuid(), new TreasuryBox('branch-a', 'bank', 'DOP'), new BankStatement(BusinessDate::on('2031-12-11'), '-256.00'));
    $inTransit = $sheets->movements($bankSheet['id'], 'in_transit', 1)['data'];
    $inTransitEntryIds = array_column($inTransit, 'entry_id');
    check(in_array($resExpense['entry_id'], $inTransitEntryIds, true), 'Transfer expense appears automatically in bank reconciliation');
    $sheets->discard($uuid(), $bankSheet['id'], $bankSheet['revision']);
    // Check bank movements directly:
    $bankMovements = $treasury->movements(new TreasuryBox('branch-a', 'bank', 'DOP'), ['from' => '2031-12-06', 'to' => '2031-12-11'], 1)['data'];
    check(in_array($resExpense['entry_id'], array_column($bankMovements, 'entry_id'), true), 'Transfer expense appears in bank movements');
    // Check cash closing and movements on branch-a (open on 2031-12-25; later reopen so integration.php runtime checks can close 2031-12-05).
    $cashAOn25 = (string) DB::selectOne(<<<'SQL'
        SELECT round(coalesce(sum(l.amount_currency), 0), 2)::text AS amount FROM apollo_finance_entries e
            JOIN accounts_account_move_lines l ON l.move_id = e.move_id
            JOIN apollo_finance_accounts a ON a.operator_id = e.operator_id AND a.account_id = l.account_id AND a.role = 'cash_dop' AND a.branch_id = 'branch-a'
            WHERE e.operator_id = ? AND e.entry_date <= '2031-12-25'
        SQL, [OPERATOR])->amount;
    $expCashClose = $register(['branchId' => 'branch-a', 'date' => '2031-12-25', 'amount' => '30.00', 'merchant' => 'Peaje A', 'receiptNumber' => 'PA-1']);
    $expectedAfterExpA = $sum($cashAOn25, '-30.00');
    $closingA = $closings->close($uuid(), new CashCount('branch-a', 'DOP', BusinessDate::on('2031-12-25'), $expectedAfterExpA));
    check($closingA['expected_amount'] === $expectedAfterExpA && $closingA['difference_amount'] === '0.00', 'Cash expense is counted in cash closing expected_amount');
    $cashMovementsA = $treasury->movements(new TreasuryBox('branch-a', 'cash', 'DOP'), ['from' => '2031-12-25', 'to' => '2031-12-25'], 1)['data'];
    check(in_array([$expCashClose['entry_id'], '-30.00'], array_map(static fn (array $row): array => [$row['entry_id'], $row['amount']], $cashMovementsA), true), 'Cash expense appears in cash movements after closing');
    // Voiding on a closed cash day is refused with cash_day_closed; later day or reopen allows it.
    $voidExpA = $askVoid($expCashClose['id'], 1, 'Prueba caja cerrada');
    $clock->day = '2031-12-25';
    check($codeOfRefusal(fn () => $decide($second, $voidExpA['id'], true)) === FinanceConflict::CASH_DAY_CLOSED, 'Voiding cash expense on closed day is refused');
    $clock->day = '2031-12-28';
    $decide($second, $voidExpA['id'], true);
    $decide($second, $closings->requestReopening($uuid(), $closingA['id'], 1, 'Reapertura tras prueba de gastos')['id'], true);

    // Register a transfer expense on branch-b to test branch isolation cleanly (branch-b cash is closed in supplier-payments.php).
    $expB = $register(['branchId' => 'branch-b', 'method' => 'transfer', 'date' => '2031-12-25', 'amount' => '30.00', 'merchant' => 'Peaje B', 'receiptNumber' => 'PB-1']);

    // 10. Branch isolation, operator isolation, and permissions.
    check(array_intersect([$first['id'], $usdExpense['id']], array_column($as($branchA, fn () => $expenses->list([], 1))['data'], 'id')) !== []
        && ! in_array($expB['id'], array_column($as($branchA, fn () => $expenses->list([], 1))['data'], 'id'), true), 'Branch-a only lists branch-a expenses');
    fails(fn () => $as($branchA, fn () => $expenses->find($expB['id'])), FinanceNotFound::class);
    fails(fn () => $as($branchA, fn () => $askVoid($expB['id'], 1, 'Motivo')), FinanceNotFound::class);
    $voidExpB = $askVoid($expB['id'], 1, 'Anulación de otra sucursal');
    $seenByA = array_column($as($branchA, fn () => $approvals->list([], 1))['data'], 'id');
    check(in_array($voidExpA['id'], $seenByA, true) && ! in_array($voidExpB['id'], $seenByA, true)
        && in_array($voidExpB['id'], array_column($approvals->list([], 1)['data'], 'id'), true), 'Branch-a only sees the void requests of its own expenses');
    $decide($second, $voidExpB['id'], false);
    fails(fn () => $as($branchA, fn () => $register(['branchId' => 'branch-b', 'merchant' => 'X', 'receiptNumber' => 'X-1'])), AccessDenied::class);
    fails(fn () => $as($branchA, fn () => $expenses->list(['branch_id' => 'branch-b'], 1)), AccessDenied::class);

    fails(fn () => $as($member(OTHER_OPERATOR), fn () => $expenses->find($first['id'])), FinanceNotFound::class);
    fails(fn () => $as($member(OTHER_OPERATOR), fn () => $askVoid($first['id'], 1, 'Motivo')), FinanceNotFound::class);
    check($as($member(OTHER_OPERATOR), fn () => $expenses->list([], 1))['data'] === [], 'Other operator lists nothing');

    foreach ([['finance.view'], ['finance.view', 'finance.invoice', 'finance.receivable', 'finance.refund']] as $caps) {
        fails(fn () => $as($member(OPERATOR, null, $caps), fn () => $register(['merchant' => 'P1', 'receiptNumber' => 'P1'])), AccessDenied::class);
        fails(fn () => $as($member(OPERATOR, null, $caps), fn () => $askVoid($reusedReceipt['id'], 1, 'Motivo')), AccessDenied::class);
        fails(fn () => $as($member(OPERATOR, null, $caps), fn () => $expenses->reservation($agencyResCode)), AccessDenied::class);
    }
    fails(fn () => $as($member(OPERATOR, null, ['reservations.view']), fn () => $expenses->list([], 1)), AccessDenied::class);
    fails(fn () => $as($member(OPERATOR, null, ['reservations.view']), fn () => $expenses->find($first['id'])), AccessDenied::class);

    // 11. Database triggers block tampered or mismatched expense records and retain append-only history.
    $row = (array) DB::table('apollo_finance_expenses')->where('id', $reusedReceipt['id'])->first();
    $frozen(fn () => DB::table('apollo_finance_expenses')->insert([...$row, 'id' => $uuid(), 'entry_id' => $first['entry_id'], 'merchant' => 'Tamper', 'receipt_number' => 'TMP-1', 'merchant_key' => 'TAMPER', 'receipt_number_key' => 'TMP-1']));
    $frozen(fn () => DB::table('apollo_finance_expenses')->where('id', $reusedReceipt['id'])->update(['amount' => '1.00']));
    $frozen(fn () => DB::table('apollo_finance_expenses')->delete());
    $frozen(fn () => DB::table('apollo_finance_expense_voids')->delete());

    // 12. Trial balance and balance sheet (before the synthetic off-balance test move on 2031-12-29) stay balanced at the end.
    check($entries->trialBalance('2031-01-01', '2032-12-31')['balanced'] === true, 'Trial balance balanced at the end');
    check($entries->balanceSheet('2031-12-28')['balanced'] === true, 'Balance sheet balanced at the end');

    $clock->day = '2031-12-05';
})();
