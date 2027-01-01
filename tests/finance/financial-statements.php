<?php

declare(strict_types=1);

use Apollo\Finance\Application\Entries;
use Apollo\Finance\Application\EntryStore;
use Apollo\Finance\Application\FinanceOperations;
use Apollo\Finance\Application\Ledger;
use Apollo\Finance\Application\LedgerPosting;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Finance\Infrastructure\Aureus\BoundCompanyContext;
use Apollo\Identity\Contracts\AccessDenied;
use Illuminate\Support\Facades\DB;
use Webkul\Account\AccountManager;
use Webkul\Account\Enums\AccountType;
use Webkul\Account\Enums\DisplayType;
use Webkul\Account\Enums\MoveState;
use Webkul\Account\Enums\MoveType;
use Webkul\Account\Models\Account;
use Webkul\Account\Models\Move;
use Webkul\Account\Models\MoveLine;

// Income statement and balance sheet: independent line sum in DOP/USD, account_type classification
// (ignoring code/name), net_income == delta of accumulated_result, contrary balances, off_balance handling,
// range bounds, branch/operator isolation, permissions, and unbalanced ledger surfacing.
(static function () use (
    $app,
    $as,
    $branchA,
    $branchB,
    $clock,
    $entries,
    $member,
    $post,
    $user,
    $uuid,
): void {
    // treasury.php leaves branch-b's DOP cash box closed through 24 December 2031; 2031-12 is open and USD rate exists on 2031-12-05.
    $clock->day = '2031-12-28';
    $companyId = (int) DB::table('apollo_finance_books')->where('operator_id', OPERATOR)->value('company_id');

    $createAccount = static fn (string $role, string $code, string $name, AccountType $type): int => BoundCompanyContext::during($companyId, static function () use ($role, $code, $name, $type, $companyId, $user): int {
        $account = Account::query()->create([
            'code'         => $code,
            'name'         => $name,
            'account_type' => $type,
            'deprecated'   => false,
            'reconcile'    => false,
            'creator_id'   => $user,
        ]);
        $account->companies()->attach($companyId);
        DB::table('apollo_finance_accounts')->insert([
            'operator_id' => OPERATOR,
            'role'        => $role,
            'branch_id'   => '',
            'currency'    => null,
            'account_id'  => $account->getKey(),
        ]);

        return (int) $account->getKey();
    });

    $sealMove = static function (string $date, string $number, ?string $branchId, array $lines) use ($companyId, $user, $uuid): void {
        $moveId = BoundCompanyContext::during($companyId, static function () use ($companyId, $user, $date, $number, $lines): int {
            $journalId = (int) DB::table('apollo_finance_journals')->where('operator_id', OPERATOR)->where('role', 'general')->value('journal_id');
            $currencyId = (int) DB::table('currencies')->where('name', 'DOP')->value('id');
            $move = Move::query()->create([
                'move_type'   => MoveType::ENTRY,
                'state'       => MoveState::DRAFT,
                'journal_id'  => $journalId,
                'company_id'  => $companyId,
                'currency_id' => $currencyId,
                'creator_id'  => $user,
                'date'        => $date,
                'name'        => $number,
                'reference'   => 'Asiento sintético de estados financieros',
            ]);
            foreach ($lines as [$accountId, $debit, $credit, $label]) {
                $bal = Cents::format(Cents::parse($debit) - Cents::parse($credit));
                MoveLine::query()->create([
                    'move_id'         => $move->getKey(),
                    'account_id'      => $accountId,
                    'name'            => $label,
                    'display_type'    => DisplayType::PRODUCT,
                    'currency_id'     => $currencyId,
                    'creator_id'      => $user,
                    'debit'           => $debit,
                    'credit'          => $credit,
                    'balance'         => $bal,
                    'amount_currency' => $bal,
                ]);
            }
            $accounting = app()->make(AccountManager::class);
            $accounting->confirmMove($accounting->computeAccountMove($move->refresh()));

            return (int) $move->getKey();
        });
        DB::table('apollo_finance_entries')->insert([
            'operator_id' => OPERATOR,
            'id'          => $uuid(),
            'move_id'     => $moveId,
            'number'      => $number,
            'journal'     => 'general',
            'branch_id'   => $branchId,
            'entry_date'  => $date,
            'currency'    => 'DOP',
            'rate_id'     => null,
            'rate'        => null,
        ]);
    };

    // Independent reference calculators directly from sealed Apollo lines in PostgreSQL.
    $sortAccounts = static function (array $rows): array {
        usort($rows, static fn (array $a, array $b): int => [$a['code'] === null ? 1 : 0, $a['code'] ?? '', $a['id']]
            <=> [$b['code'] === null ? 1 : 0, $b['code'] ?? '', $b['id']]);

        return array_map(static fn (array $r): array => [
            'role'   => $r['role'],
            'code'   => $r['code'],
            'name'   => $r['name'],
            'amount' => Cents::format($r['cents']),
        ], $rows);
    };

    $independentIncomeStatement = static function (string $operator, ?string $branchId, string $from, string $to) use ($sortAccounts): array {
        $lines = DB::select(<<<'SQL'
            SELECT a.id AS account_id, fa.role AS account_role, a.code AS account_code, a.name AS account_name,
                a.account_type, round(l.debit, 2)::text AS debit, round(l.credit, 2)::text AS credit
            FROM apollo_finance_entries e
            JOIN accounts_account_move_lines l ON l.move_id = e.move_id
            JOIN accounts_accounts a ON a.id = l.account_id
            LEFT JOIN apollo_finance_accounts fa ON fa.operator_id = e.operator_id AND fa.account_id = a.id
            WHERE e.operator_id = ?
              AND e.entry_date >= ?
              AND e.entry_date <= ?
              AND (?::text IS NULL OR e.branch_id = ?)
            SQL, [$operator, $from, $to, $branchId, $branchId]);

        $grouped = [];
        foreach ($lines as $line) {
            $id = (int) $line->account_id;
            $grouped[$id] ??= [
                'id'           => $id,
                'role'         => $line->account_role,
                'code'         => $line->account_code,
                'name'         => $line->account_name,
                'account_type' => $line->account_type,
                'cents'        => 0,
            ];
            $grouped[$id]['cents'] += Cents::parse($line->debit) - Cents::parse($line->credit);
        }

        $sections = ['income' => [], 'direct_cost' => [], 'other_expenses' => [], 'other_income' => [], 'unclassified' => []];
        $subtotals = ['income' => 0, 'direct_cost' => 0, 'other_expenses' => 0, 'other_income' => 0, 'unclassified' => 0];
        foreach ($grouped as $acc) {
            if ($acc['cents'] === 0) {
                continue;
            }
            $type = $acc['account_type'];
            if ($type === 'income') {
                $acc['cents'] = -$acc['cents'];
                $sections['income'][] = $acc;
                $subtotals['income'] += $acc['cents'];
            } elseif ($type === 'expense_direct_cost') {
                $sections['direct_cost'][] = $acc;
                $subtotals['direct_cost'] += $acc['cents'];
            } elseif (in_array($type, ['expense', 'expense_depreciation'], true)) {
                $sections['other_expenses'][] = $acc;
                $subtotals['other_expenses'] += $acc['cents'];
            } elseif ($type === 'income_other') {
                $acc['cents'] = -$acc['cents'];
                $sections['other_income'][] = $acc;
                $subtotals['other_income'] += $acc['cents'];
            } elseif (! str_starts_with($type, 'asset_') && ! str_starts_with($type, 'liability_') && ! in_array($type, ['equity', 'equity_unaffected'], true)) {
                $sections['unclassified'][] = $acc;
                $subtotals['unclassified'] += $acc['cents'];
            }
        }
        $gross = $subtotals['income'] - $subtotals['direct_cost'];
        $net = $gross - $subtotals['other_expenses'] + $subtotals['other_income'];

        return [
            'from'           => $from,
            'to'             => $to,
            'currency'       => 'DOP',
            'income'         => ['accounts' => $sortAccounts($sections['income']), 'subtotal' => Cents::format($subtotals['income'])],
            'direct_cost'    => ['accounts' => $sortAccounts($sections['direct_cost']), 'subtotal' => Cents::format($subtotals['direct_cost'])],
            'gross_profit'   => Cents::format($gross),
            'other_expenses' => ['accounts' => $sortAccounts($sections['other_expenses']), 'subtotal' => Cents::format($subtotals['other_expenses'])],
            'other_income'   => ['accounts' => $sortAccounts($sections['other_income']), 'subtotal' => Cents::format($subtotals['other_income'])],
            'net_income'     => Cents::format($net),
            'unclassified'   => ['accounts' => $sortAccounts($sections['unclassified']), 'subtotal' => Cents::format($subtotals['unclassified'])],
        ];
    };

    $independentBalanceSheet = static function (string $operator, ?string $branchId, string $asOf) use ($sortAccounts): array {
        $lines = DB::select(<<<'SQL'
            SELECT a.id AS account_id, fa.role AS account_role, a.code AS account_code, a.name AS account_name,
                a.account_type, round(l.debit, 2)::text AS debit, round(l.credit, 2)::text AS credit
            FROM apollo_finance_entries e
            JOIN accounts_account_move_lines l ON l.move_id = e.move_id
            JOIN accounts_accounts a ON a.id = l.account_id
            LEFT JOIN apollo_finance_accounts fa ON fa.operator_id = e.operator_id AND fa.account_id = a.id
            WHERE e.operator_id = ?
              AND e.entry_date <= ?
              AND (?::text IS NULL OR e.branch_id = ?)
            SQL, [$operator, $asOf, $branchId, $branchId]);

        $grouped = [];
        foreach ($lines as $line) {
            $id = (int) $line->account_id;
            $grouped[$id] ??= [
                'id'           => $id,
                'role'         => $line->account_role,
                'code'         => $line->account_code,
                'name'         => $line->account_name,
                'account_type' => $line->account_type,
                'cents'        => 0,
            ];
            $grouped[$id]['cents'] += Cents::parse($line->debit) - Cents::parse($line->credit);
        }

        $sections = ['assets' => [], 'liabilities' => [], 'equity' => [], 'unclassified' => []];
        $subtotals = ['assets' => 0, 'liabilities' => 0, 'equity' => 0, 'accumulated' => 0, 'unclassified' => 0];
        foreach ($grouped as $acc) {
            if ($acc['cents'] === 0) {
                continue;
            }
            $type = $acc['account_type'];
            if (str_starts_with($type, 'asset_')) {
                $sections['assets'][] = $acc;
                $subtotals['assets'] += $acc['cents'];
            } elseif (str_starts_with($type, 'liability_')) {
                $acc['cents'] = -$acc['cents'];
                $sections['liabilities'][] = $acc;
                $subtotals['liabilities'] += $acc['cents'];
            } elseif (in_array($type, ['equity', 'equity_unaffected'], true)) {
                $acc['cents'] = -$acc['cents'];
                $sections['equity'][] = $acc;
                $subtotals['equity'] += $acc['cents'];
            } elseif (in_array($type, ['income', 'income_other', 'expense_direct_cost', 'expense', 'expense_depreciation'], true)) {
                $subtotals['accumulated'] += -$acc['cents'];
            } else {
                $sections['unclassified'][] = $acc;
                $subtotals['unclassified'] += $acc['cents'];
            }
        }
        $equitySubtotal = $subtotals['equity'] + $subtotals['accumulated'];
        $liabAndEquity = $subtotals['liabilities'] + $equitySubtotal;

        return [
            'as_of'       => $asOf,
            'currency'    => 'DOP',
            'balanced'    => $subtotals['assets'] === $liabAndEquity,
            'assets'      => ['accounts' => $sortAccounts($sections['assets']), 'subtotal' => Cents::format($subtotals['assets'])],
            'liabilities' => ['accounts' => $sortAccounts($sections['liabilities']), 'subtotal' => Cents::format($subtotals['liabilities'])],
            'equity'      => [
                'accounts'           => $sortAccounts($sections['equity']),
                'accumulated_result' => ['calculated' => true, 'amount' => Cents::format($subtotals['accumulated'])],
                'subtotal'           => Cents::format($equitySubtotal),
            ],
            'liabilities_and_equity' => Cents::format($liabAndEquity),
            'unclassified'           => ['accounts' => $sortAccounts($sections['unclassified']), 'subtotal' => Cents::format($subtotals['unclassified'])],
        ];
    };

    // 1. USD entry on 2031-12-05 (rate 58.98765432) and DOP entries with direct cost, other expenses (deceptively named/coded),
    // exchange/cash differences, equity, and contrary balances on 2031-12-27.
    $post->post($uuid(), new EntryDraft(
        'sales',
        BusinessDate::on('2031-12-05'),
        'USD',
        'Servicio USD para estados financieros',
        [
            EntryLine::debit('receivable', '10.00', 'Por cobrar USD'),
            EntryLine::credit('income', '10.00', 'Ingreso USD'),
        ],
        'branch-a',
    ));
    $post->post($uuid(), new EntryDraft(
        'purchases',
        BusinessDate::on('2031-12-27'),
        'DOP',
        'Costo directo de prueba',
        [
            EntryLine::debit('cost', '300.00', 'Costo directo'),
            EntryLine::credit('payable', '300.00', 'Proveedor'),
        ],
        'branch-b',
    ));
    // Exchange loss (debit on income_other) -> negative in other_income section.
    $post->post($uuid(), new EntryDraft(
        'exchange_difference',
        BusinessDate::on('2031-12-27'),
        'DOP',
        'Pérdida cambiaria sintética',
        [
            EntryLine::debit('exchange_difference', '25.50', 'Pérdida cambiaria'),
            EntryLine::credit('receivable', '25.50', 'Ajuste por cobrar'),
        ],
        'branch-a',
    ));
    // Deceptively coded/named accounts: code starts with 41xx / name says "Ingreso", but account_type is EXPENSE / EXPENSE_DEPRECIATION.
    $misleadingExpenseId = $createAccount('test_expense', '4199', 'Ingresos aparentes (gasto administrativo)', AccountType::EXPENSE);
    $depreciationId = $createAccount('test_depreciation', '6201', 'Depreciación sintética', AccountType::EXPENSE_DEPRECIATION);
    $equityId = $createAccount('test_equity', '3101', 'Aporte de capital sintético', AccountType::EQUITY);
    $payableId = (int) DB::table('apollo_finance_accounts')->where('operator_id', OPERATOR)->where('role', 'payable')->value('account_id');
    $receivableId = (int) DB::table('apollo_finance_accounts')->where('operator_id', OPERATOR)->where('role', 'receivable')->value('account_id');
    $cashAId = (int) DB::table('apollo_finance_accounts')->where('operator_id', OPERATOR)->where('role', 'cash_dop')->where('branch_id', 'branch-a')->value('account_id');
    $incomeId = (int) DB::table('apollo_finance_accounts')->where('operator_id', OPERATOR)->where('role', 'income')->value('account_id');
    $costId = (int) DB::table('apollo_finance_accounts')->where('operator_id', OPERATOR)->where('role', 'cost')->value('account_id');

    $sealMove('2031-12-27', 'DIA/2031/99911', 'branch-a', [
        [$misleadingExpenseId, '40.00', '0.00', 'Gasto administrativo'],
        [$depreciationId, '15.00', '0.00', 'Depreciación'],
        [$payableId, '0.00', '55.00', 'Acreedor gastos'],
    ]);
    $sealMove('2031-12-27', 'DIA/2031/99912', null, [
        [$receivableId, '1000.00', '0.00', 'Aporte por cobrar'],
        [$equityId, '0.00', '1000.00', 'Capital aportado'],
    ]);
    // On 2031-12-28: reversal of income (net debit on income) and credit on direct cost -> contrary balances on 2031-12-28!
    $sealMove('2031-12-28', 'DIA/2031/99913', 'branch-a', [
        [$incomeId, '120.00', '0.00', 'Reversión de ingreso'],
        [$costId, '0.00', '35.00', 'Rebaja de costo'],
        [$payableId, '0.00', '85.00', 'Ajuste por pagar'],
    ]);

    // 2. Match independent sums across ranges, boundaries, and empty dates.
    foreach ([
        ['2031-01-01', '2031-12-31'],
        ['2031-12-05', '2031-12-26'],
        ['2031-12-27', '2031-12-27'],
        ['2031-12-28', '2031-12-28'],
        ['2020-01-01', '2020-12-31'],
    ] as [$from, $to]) {
        $actualIs = $entries->incomeStatement($from, $to);
        $expectedIs = $independentIncomeStatement(OPERATOR, null, $from, $to);
        check($actualIs === $expectedIs, 'Income statement matches independent line sum for '.$from.'..'.$to);
    }

    foreach (['2020-12-31', '2031-12-04', '2031-12-05', '2031-12-26', '2031-12-27', '2031-12-28', '2031-12-31'] as $asOf) {
        $actualBs = $entries->balanceSheet($asOf);
        $expectedBs = $independentBalanceSheet(OPERATOR, null, $asOf);
        check($actualBs === $expectedBs, 'Balance sheet matches independent line sum at '.$asOf);
        check($actualBs['balanced'] === true, 'Balance sheet balances at '.$asOf);
    }

    // 3. Period net_income equals change in accumulated_result between two balance sheets.
    foreach ([
        ['2031-12-05', '2031-12-26', '2031-12-04'],
        ['2031-12-27', '2031-12-28', '2031-12-26'],
        ['2031-01-01', '2031-12-31', '2030-12-31'],
    ] as [$from, $to, $dayBefore]) {
        $period = $entries->incomeStatement($from, $to);
        $bsStart = $entries->balanceSheet($dayBefore);
        $bsEnd = $entries->balanceSheet($to);
        $delta = Cents::signed($bsEnd['equity']['accumulated_result']['amount'])
            - Cents::signed($bsStart['equity']['accumulated_result']['amount']);
        check(Cents::format($delta) === $period['net_income'], 'Net income matches accumulated_result delta for '.$from.'..'.$to);
    }

    // 4. Verify account_type classification (ignoring misleading code/name), contrary balances, and calculated line flag.
    $dec27 = $entries->incomeStatement('2031-12-27', '2031-12-27');
    check(array_column($dec27['other_expenses']['accounts'], 'code') === ['4199', '6201']
        && $dec27['other_expenses']['subtotal'] === '55.00', 'Deceptively coded/named expense accounts stay in other_expenses');
    check(str_starts_with($dec27['other_income']['subtotal'], '-'), 'Exchange loss makes other_income negative');
    $dec28 = $entries->incomeStatement('2031-12-28', '2031-12-28');
    check($dec28['income']['subtotal'] === '-120.00' && $dec28['direct_cost']['subtotal'] === '-35.00'
        && $dec28['gross_profit'] === '-85.00' && $dec28['net_income'] === '-85.00', 'Contrary balances appear negative in income and direct_cost');
    $bs27 = $entries->balanceSheet('2031-12-27');
    check($bs27['equity']['accumulated_result']['calculated'] === true
        && array_column($bs27['equity']['accounts'], 'code') === ['3101'], 'Accumulated result is separate and marked calculated');

    // Empty and range validation.
    $emptyIs = $entries->incomeStatement('2020-01-01', '2020-12-31');
    check($emptyIs['net_income'] === '0.00' && $emptyIs['gross_profit'] === '0.00' && $emptyIs['income']['accounts'] === [], 'Empty income statement is zero');
    $emptyBs = $entries->balanceSheet('2020-12-31');
    check($emptyBs['balanced'] === true && $emptyBs['assets']['accounts'] === [] && $emptyBs['equity']['accumulated_result']['amount'] === '0.00', 'Empty balance sheet balances at zero');
    fails(fn () => $entries->incomeStatement('2031-12-28', '2031-12-27'), InvalidArgumentException::class);
    fails(fn () => $entries->incomeStatement('2031-02-29', '2031-03-01'), InvalidArgumentException::class);
    fails(fn () => $entries->balanceSheet('2031-02-29'), InvalidArgumentException::class);

    // 5. Branch scope, other operator isolation, and permissions.
    check($as($branchA, fn () => $entries->incomeStatement('2031-01-01', '2031-12-31'))
        === $independentIncomeStatement(OPERATOR, 'branch-a', '2031-01-01', '2031-12-31'), 'Branch-a income statement matches branch-a only');
    check($as($branchB, fn () => $entries->incomeStatement('2031-01-01', '2031-12-31'))
        === $independentIncomeStatement(OPERATOR, 'branch-b', '2031-01-01', '2031-12-31'), 'Branch-b income statement matches branch-b only');
    check($as($branchA, fn () => $entries->balanceSheet('2031-12-31'))
        === $independentBalanceSheet(OPERATOR, 'branch-a', '2031-12-31'), 'Branch-a balance sheet matches branch-a only');
    check($as($branchB, fn () => $entries->balanceSheet('2031-12-31'))
        === $independentBalanceSheet(OPERATOR, 'branch-b', '2031-12-31'), 'Branch-b balance sheet matches branch-b only');
    check($as($member(OTHER_OPERATOR), fn () => $entries->incomeStatement('2031-01-01', '2031-12-31'))
        === $independentIncomeStatement(OTHER_OPERATOR, null, '2031-01-01', '2031-12-31'), 'Other operator income statement isolated');
    check($as($member(OTHER_OPERATOR), fn () => $entries->balanceSheet('2031-12-31'))
        === $independentBalanceSheet(OTHER_OPERATOR, null, '2031-12-31'), 'Other operator balance sheet isolated');
    fails(fn () => $as($member(OPERATOR, null, ['reservations.view']), fn () => $entries->incomeStatement('2031-01-01', '2031-12-31')), AccessDenied::class);
    fails(fn () => $as($member(OPERATOR, null, ['reservations.view']), fn () => $entries->balanceSheet('2031-12-31')), AccessDenied::class);
    check($as($member(OPERATOR, null, ['finance.view']), fn () => $entries->incomeStatement('2031-12-27', '2031-12-27')) === $dec27, 'finance.view reads income statement');
    check($as($member(OPERATOR, null, ['finance.view']), fn () => $entries->balanceSheet('2031-12-27')) === $bs27, 'finance.view reads balance sheet');

    // 6. Unmapped account_type (off_balance) is surfaced in unclassified and makes balance sheet unbalanced when paired with asset/P&L.
    $offBalanceId = $createAccount('test_off_balance', '9101', 'Garantías recibidas fuera de balance', AccountType::OFF_BALANCE);
    $sealMove('2031-12-29', 'DIA/2031/99914', 'branch-a', [
        [$cashAId, '50.00', '0.00', 'Efectivo contra cuenta fuera de balance'],
        [$offBalanceId, '0.00', '50.00', 'Orden fuera de balance'],
    ]);
    $is29 = $entries->incomeStatement('2031-12-29', '2031-12-29');
    check($is29['unclassified']['accounts'] === [['role' => 'test_off_balance', 'code' => '9101', 'name' => 'Garantías recibidas fuera de balance', 'amount' => '-50.00']]
        && $is29['unclassified']['subtotal'] === '-50.00', 'off_balance surfaces in income statement unclassified');
    $bs29 = $entries->balanceSheet('2031-12-29');
    check($bs29['balanced'] === false
        && $bs29['unclassified']['accounts'] === [['role' => 'test_off_balance', 'code' => '9101', 'name' => 'Garantías recibidas fuera de balance', 'amount' => '-50.00']]
        && $bs29['unclassified']['subtotal'] === '-50.00', 'off_balance surfaces in balance sheet unclassified and breaks balance');

    // Mock unbalanced Ledger check (never hidden).
    $unbalancedEntries = new Entries(
        $app->make(FinanceOperations::class),
        $app->make(EntryStore::class),
        new class($app->make(Ledger::class)) implements Ledger
        {
            public function __construct(private Ledger $inner) {}

            public function post(LedgerPosting $posting): array
            {
                return $this->inner->post($posting);
            }

            public function read(int $companyId, array $moveIds): array
            {
                return $this->inner->read($companyId, $moveIds);
            }

            public function trialBalance(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array
            {
                return $this->inner->trialBalance($companyId, $operatorId, $branchId, $from, $to);
            }

            public function incomeStatement(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array
            {
                return $this->inner->incomeStatement($companyId, $operatorId, $branchId, $from, $to);
            }

            public function balanceSheet(int $companyId, string $operatorId, ?string $branchId, string $asOf): array
            {
                return [
                    'balanced'               => false,
                    'assets'                 => ['accounts' => [['role' => 'cash_dop', 'code' => '1101', 'name' => 'Caja DOP', 'amount' => '100.00']], 'subtotal' => '100.00'],
                    'liabilities'            => ['accounts' => [], 'subtotal' => '0.00'],
                    'equity'                 => ['accounts' => [], 'accumulated_result' => ['calculated' => true, 'amount' => '90.00'], 'subtotal' => '90.00'],
                    'liabilities_and_equity' => '90.00',
                    'unclassified'           => ['accounts' => [], 'subtotal' => '0.00'],
                ];
            }

            public function cashFlow(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array
            {
                return $this->inner->cashFlow($companyId, $operatorId, $branchId, $from, $to);
            }

            public function streamExportLines(int $companyId, string $operatorId, ?string $branchId, string $from, string $to, ?string $journal, int $chunkSize, callable $onChunk): void {}
        },
    );
    check($unbalancedEntries->balanceSheet('2031-12-29')['balanced'] === false, 'Unbalanced balance sheet flag is surfaced');

    $clock->day = '2031-12-05';
})();
