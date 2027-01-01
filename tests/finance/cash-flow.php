<?php

declare(strict_types=1);

use Apollo\Finance\Application\BoxStore;
use Apollo\Finance\Application\CashClosings;
use Apollo\Finance\Application\Deposits;
use Apollo\Finance\Application\Entries;
use Apollo\Finance\Application\EntryStore;
use Apollo\Finance\Application\FinanceOperations;
use Apollo\Finance\Application\Ledger;
use Apollo\Finance\Application\LedgerPosting;
use Apollo\Finance\Application\Periods;
use Apollo\Finance\Application\Receipts;
use Apollo\Finance\Domain\AccountingMonth;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\CashCount;
use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\DepositDraft;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Finance\Domain\ExchangeRate;
use Apollo\Finance\Domain\ReceiptDraft;
use Apollo\Finance\Infrastructure\Aureus\BoundCompanyContext;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\AuthorizedActor;
use Illuminate\Support\Facades\DB;
use Webkul\Account\AccountManager;
use Webkul\Account\Enums\AccountType;
use Webkul\Account\Enums\DisplayType;
use Webkul\Account\Enums\MoveState;
use Webkul\Account\Enums\MoveType;
use Webkul\Account\Models\Account;
use Webkul\Account\Models\Move;
use Webkul\Account\Models\MoveLine;

// Accounting cash flow: independent line sum in DOP & USD (book values without re-converting at today's rate),
// period bounds, deposits across cash->bank and deposit reversals, cross-month receipt & supplier payment
// reversals, supplier advance & application (application moves no cash), direct 61xx expense accounts,
// cash differences, unmatched accounts in `other`, branch/operator scope, permissions, empty periods,
// reconciliation with balance sheet at `to`, and unbalanced surfacing.
(static function () use (
    $app,
    $applyAdvance,
    $approvals,
    $as,
    $branchA,
    $branchB,
    $carrier,
    $charge,
    $clock,
    $colleague,
    $confirmPayment,
    $costa,
    $decide,
    $entries,
    $member,
    $payCarrier,
    $post,
    $rates,
    $reversePayment,
    $reviewer,
    $serve,
    $user,
    $uuid,
): void {
    // Open Jun and Jul 2034, completely separate from 2031/2032/2033 periods used by earlier tests.
    $clock->day = '2034-06-20';
    $companyId = (int) DB::table('apollo_finance_books')->where('operator_id', OPERATOR)->value('company_id');

    $periods = $app->make(Periods::class);
    foreach (['2034-06', '2034-07'] as $month) {
        $periods->open($uuid(), new AccountingMonth($month));
    }

    // Approve different USD rates on three different days so book value vs today's rate differs visibly.
    $rateJun1 = $rates->propose($uuid(), BusinessDate::on('2034-06-01'), new ExchangeRate('60.00000000'));
    $rates->approve($uuid(), $rateJun1['id'], 1);
    $rateJul1 = $rates->propose($uuid(), BusinessDate::on('2034-07-01'), new ExchangeRate('62.50000000'));
    $rates->approve($uuid(), $rateJul1['id'], 1);
    $rateJul15 = $rates->propose($uuid(), BusinessDate::on('2034-07-15'), new ExchangeRate('65.00000000'));
    $rates->approve($uuid(), $rateJul15['id'], 1);

    // Create a 61xx expense account (same shape as the upcoming expenses branch) and a custom equity account.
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

    $expense6991Id = $createAccount('cf_expense_6991', '6991', 'Gastos operativos sintéticos', AccountType::EXPENSE);
    $otherCapitalId = $createAccount('cf_equity_3992', '3992', 'Aporte de efectivo sintético', AccountType::EQUITY);
    $cashAId = (int) DB::table('apollo_finance_accounts')->where('operator_id', OPERATOR)->where('role', 'cash_dop')->where('branch_id', 'branch-a')->value('account_id');
    $bankAId = (int) DB::table('apollo_finance_accounts')->where('operator_id', OPERATOR)->where('role', 'bank_dop')->where('branch_id', 'branch-a')->value('account_id');

    $sealDirect = static function (string $date, string $number, ?string $branchId, array $lines, ?string $reversesEntryId = null) use ($companyId, $user, $uuid): string {
        $entryId = $uuid();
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
                'reference'   => 'Asiento directo de flujo de efectivo',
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
            'operator_id'       => OPERATOR,
            'id'                => $entryId,
            'move_id'           => $moveId,
            'number'            => $number,
            'journal'           => 'general',
            'branch_id'         => $branchId,
            'entry_date'        => $date,
            'currency'          => 'DOP',
            'rate_id'           => null,
            'rate'              => null,
            'reverses_entry_id' => $reversesEntryId,
        ]);

        return $entryId;
    };

    // Independent reference calculator from sealed lines in PostgreSQL.
    $independentCashFlow = static function (string $operator, ?string $branchId, string $from, string $to): array {
        $rows = DB::select(<<<'SQL'
            SELECT e.id AS entry_id, e.entry_date::text AS entry_date, e.reverses_entry_id,
                l.account_id, a.account_type, fa.role AS account_role, fa.branch_id AS account_branch_id, fa.currency AS account_currency,
                round(l.debit, 2)::text AS debit, round(l.credit, 2)::text AS credit, round(l.amount_currency, 2)::text AS amount_currency
            FROM apollo_finance_entries e
            JOIN accounts_account_move_lines l ON l.move_id = e.move_id
            JOIN accounts_accounts a ON a.id = l.account_id
            LEFT JOIN apollo_finance_accounts fa ON fa.operator_id = e.operator_id AND fa.account_id = a.id
            WHERE e.operator_id = ?
              AND e.entry_date <= ?
              AND (?::text IS NULL OR e.branch_id = ?)
            ORDER BY e.entry_date, e.number, l.id
            SQL, [$operator, $to, $branchId, $branchId]);

        $byEntry = [];
        foreach ($rows as $row) {
            $byEntry[$row->entry_id][] = $row;
        }

        $origNetByEntry = [];
        foreach ($rows as $row) {
            if ($row->reverses_entry_id !== null && ! isset($origNetByEntry[$row->reverses_entry_id])) {
                $origLines = DB::select(<<<'SQL'
                    SELECT a.account_type, round(l.debit, 2)::text AS debit, round(l.credit, 2)::text AS credit
                    FROM apollo_finance_entries e
                    JOIN accounts_account_move_lines l ON l.move_id = e.move_id
                    JOIN accounts_accounts a ON a.id = l.account_id
                    WHERE e.operator_id = ? AND e.id = ?
                    SQL, [$operator, $row->reverses_entry_id]);
                $origNet = 0;
                foreach ($origLines as $ol) {
                    if ($ol->account_type === 'asset_cash') {
                        $origNet += Cents::parse($ol->debit) - Cents::parse($ol->credit);
                    }
                }
                $origNetByEntry[$row->reverses_entry_id] = $origNet;
            }
        }

        $boxes = [];
        $reasons = [
            'customer_receipts' => ['inflows' => 0, 'outflows' => 0],
            'supplier_payments' => ['inflows' => 0, 'outflows' => 0],
            'expenses'          => ['inflows' => 0, 'outflows' => 0],
            'cash_differences'  => ['inflows' => 0, 'outflows' => 0],
            'other'             => ['inflows' => 0, 'outflows' => 0],
        ];
        $sumOpening = 0;
        $sumInflows = 0;
        $sumOutflows = 0;
        $sumTransfers = 0;
        $sumClosing = 0;

        foreach ($byEntry as $entryId => $lines) {
            $cashLines = array_values(array_filter($lines, static fn (object $l): bool => $l->account_type === 'asset_cash'));
            if ($cashLines === []) {
                continue;
            }
            $nonCashLines = array_values(array_filter($lines, static fn (object $l): bool => $l->account_type !== 'asset_cash'));
            $entryDate = $lines[0]->entry_date;
            $reversesId = $lines[0]->reverses_entry_id;
            $origNet = $reversesId !== null ? ($origNetByEntry[$reversesId] ?? 0) : 0;

            foreach ($cashLines as $cl) {
                $accId = (int) $cl->account_id;
                $netDop = Cents::parse($cl->debit) - Cents::parse($cl->credit);
                $netCur = Cents::signed($cl->amount_currency);
                $isBox = in_array($cl->account_role, ['cash_dop', 'cash_usd', 'bank_dop', 'bank_usd'], true);
                if ($isBox) {
                    $boxes[$accId] ??= [
                        'branch_id'       => $cl->account_branch_id,
                        'type'            => explode('_', $cl->account_role)[0],
                        'currency'        => $cl->account_currency,
                        'opening_cur'     => 0, 'inflows_cur' => 0, 'outflows_cur' => 0, 'transfers_cur' => 0, 'closing_cur' => 0,
                        'opening_dop'     => 0, 'inflows_dop' => 0, 'outflows_dop' => 0, 'transfers_dop' => 0, 'closing_dop' => 0,
                    ];
                }
                if ($entryDate < $from) {
                    $sumOpening += $netDop;
                    if ($isBox) {
                        $boxes[$accId]['opening_cur'] += $netCur;
                        $boxes[$accId]['opening_dop'] += $netDop;
                    }
                } else {
                    if ($nonCashLines === []) {
                        $sumTransfers += $netDop;
                        if ($isBox) {
                            $boxes[$accId]['transfers_cur'] += $netCur;
                            $boxes[$accId]['transfers_dop'] += $netDop;
                        }
                    } else {
                        if ($reversesId !== null && $origNet > 0) {
                            $sumInflows += $netDop;
                            if ($isBox) {
                                $boxes[$accId]['inflows_cur'] += $netCur;
                                $boxes[$accId]['inflows_dop'] += $netDop;
                            }
                        } elseif ($reversesId !== null && $origNet < 0) {
                            $sumOutflows += -$netDop;
                            if ($isBox) {
                                $boxes[$accId]['outflows_cur'] += -$netCur;
                                $boxes[$accId]['outflows_dop'] += -$netDop;
                            }
                        } elseif ($netDop > 0 || ($netDop === 0 && $netCur > 0)) {
                            $sumInflows += $netDop;
                            if ($isBox) {
                                $boxes[$accId]['inflows_cur'] += $netCur;
                                $boxes[$accId]['inflows_dop'] += $netDop;
                            }
                        } else {
                            $sumOutflows += -$netDop;
                            if ($isBox) {
                                $boxes[$accId]['outflows_cur'] += -$netCur;
                                $boxes[$accId]['outflows_dop'] += -$netDop;
                            }
                        }
                    }
                }
                $sumClosing += $netDop;
                if ($isBox) {
                    $boxes[$accId]['closing_cur'] += $netCur;
                    $boxes[$accId]['closing_dop'] += $netDop;
                }
            }

            if ($entryDate >= $from) {
                foreach ($nonCashLines as $nl) {
                    $impact = Cents::parse($nl->credit) - Cents::parse($nl->debit);
                    $reason = match (true) {
                        in_array($nl->account_role, ['customer_advances', 'receivable'], true) || $nl->account_type === 'asset_receivable' => 'customer_receipts',
                        in_array($nl->account_role, ['supplier_advances', 'payable'], true) || $nl->account_type === 'liability_payable'   => 'supplier_payments',
                        $nl->account_type === 'expense'                                                                                    => 'expenses',
                        $nl->account_role === 'cash_difference'                                                                            => 'cash_differences',
                        default                                                                                                            => 'other',
                    };
                    if ($reversesId !== null && $origNet > 0) {
                        $reasons[$reason]['inflows'] += $impact;
                    } elseif ($reversesId !== null && $origNet < 0) {
                        $reasons[$reason]['outflows'] += -$impact;
                    } elseif ($impact > 0) {
                        $reasons[$reason]['inflows'] += $impact;
                    } else {
                        $reasons[$reason]['outflows'] += -$impact;
                    }
                }
            }
        }

        $reasonList = [];
        foreach ($reasons as $name => $vals) {
            if ($vals['inflows'] !== 0 || $vals['outflows'] !== 0) {
                $reasonList[] = [
                    'reason'   => $name,
                    'inflows'  => Cents::format($vals['inflows']),
                    'outflows' => Cents::format($vals['outflows']),
                    'net'      => Cents::format($vals['inflows'] - $vals['outflows']),
                ];
            }
        }

        $boxList = array_values(array_filter($boxes, static fn (array $b): bool => $b['opening_cur'] !== 0 || $b['inflows_cur'] !== 0
            || $b['outflows_cur'] !== 0 || $b['transfers_cur'] !== 0 || $b['closing_cur'] !== 0
            || $b['opening_dop'] !== 0 || $b['inflows_dop'] !== 0 || $b['outflows_dop'] !== 0
            || $b['transfers_dop'] !== 0 || $b['closing_dop'] !== 0));
        usort($boxList, static fn (array $a, array $b): int => [$a['branch_id'], $b['type'], $a['currency']] <=> [$b['branch_id'], $a['type'], $b['currency']]);
        $boxRows = array_map(static fn (array $b): array => [
            'branch_id'            => $b['branch_id'],
            'type'                 => $b['type'],
            'currency'             => $b['currency'],
            'opening_balance'      => Cents::format($b['opening_cur']),
            'inflows'              => Cents::format($b['inflows_cur']),
            'outflows'             => Cents::format($b['outflows_cur']),
            'transfers'            => Cents::format($b['transfers_cur']),
            'closing_balance'      => Cents::format($b['closing_cur']),
            'book_opening_balance' => Cents::format($b['opening_dop']),
            'book_inflows'         => Cents::format($b['inflows_dop']),
            'book_outflows'        => Cents::format($b['outflows_dop']),
            'book_transfers'       => Cents::format($b['transfers_dop']),
            'book_closing_balance' => Cents::format($b['closing_dop']),
        ], $boxList);

        return [
            'from'      => $from,
            'to'        => $to,
            'branch_id' => $branchId,
            'currency'  => 'DOP',
            'balanced'  => $sumOpening + $sumInflows - $sumOutflows === $sumClosing && $sumTransfers === 0,
            'summary'   => [
                'opening_balance' => Cents::format($sumOpening),
                'inflows'         => Cents::format($sumInflows),
                'outflows'        => Cents::format($sumOutflows),
                'transfers'       => Cents::format($sumTransfers),
                'closing_balance' => Cents::format($sumClosing),
            ],
            'reasons' => $reasonList,
            'boxes'   => $boxRows,
        ];
    };

    $receipts = $app->make(Receipts::class);
    $deposits = $app->make(Deposits::class);
    $closings = $app->make(CashClosings::class);
    $boxesStore = $app->make(BoxStore::class);
    $second = new AuthorizedActor($colleague, $uuid(), OPERATOR, null, ['finance.view', 'finance.refund', 'approvals.manager']);

    // Seed an operational timeline in Jun-Jul 2034 on branch-a:
    // 1. Jun 1: USD receipt of 100.00 USD (rate 60.00 -> 6,000.00 DOP) into cash_usd, then deposit 40.00 USD (2,400.00 DOP) to bank_usd.
    $clock->day = '2034-06-01';
    $receipts->register($uuid(), new ReceiptDraft($costa, null, 'branch-a', 'cash', 'USD', '100.00', BusinessDate::on('2034-06-01'), null));
    $deposits->register($uuid(), new DepositDraft('branch-a', 'USD', '40.00', BusinessDate::on('2034-06-01'), 'Depósito USD Jun'));

    // 2. Jun 15: DOP receipt of 500.00 DOP into cash_dop (to be reversed in July!) and cash contribution of 300.00 DOP from equity (`other`).
    $clock->day = '2034-06-15';
    $junDopReceipt = $receipts->register($uuid(), new ReceiptDraft($costa, null, 'branch-a', 'cash', 'DOP', '500.00', BusinessDate::on('2034-06-15'), null));
    $sealDirect('2034-06-15', 'DIA/2034/90001', 'branch-a', [
        [$cashAId, '300.00', '0.00', 'Aporte en efectivo'],
        [$otherCapitalId, '0.00', '300.00', 'Capital aportado'],
    ]);

    // 3. Jun 20: Supplier payment (advance of 200.00 DOP from bank_dop on Jun 20), with supplier invoice applied ONLY in July (application moves NO cash!).
    // Plus a second supplier payment of 150.00 DOP on Jun 20 that is REVERSED in July, and a 20.00 DOP deposit reversed in July!
    $clock->day = '2034-06-20';
    $deposits->register($uuid(), new DepositDraft('branch-a', 'DOP', '400.00', BusinessDate::on('2034-06-20'), 'Depósito DOP Jun'));
    $depToReverse = $deposits->register($uuid(), new DepositDraft('branch-a', 'DOP', '20.00', BusinessDate::on('2034-06-20'), 'Depósito a reversar'));
    $advPayment = $payCarrier([], ['supplierId' => $carrier, 'branchId' => 'branch-a', 'currency' => 'DOP', 'method' => 'transfer', 'date' => '2034-06-20', 'amount' => '200.00', 'reference' => 'TRF-ADV-2034']);
    $confirmPayment($advPayment);
    $revPayment = $payCarrier([], ['supplierId' => $carrier, 'branchId' => 'branch-a', 'currency' => 'DOP', 'method' => 'transfer', 'date' => '2034-06-20', 'amount' => '150.00', 'reference' => 'TRF-REV-2034']);
    $confirmPayment($revPayment);

    // 4. Jul 1: USD receipt of 20.00 USD at rate 62.50 (= 1,250.00 DOP) into bank_usd (proves book value keeps 60.00 for Jun + 62.50 for Jul without re-converting at Jul 15's 65.00!).
    $clock->day = '2034-07-01';
    $receipts->register($uuid(), new ReceiptDraft($costa, null, 'branch-a', 'transfer', 'USD', '20.00', BusinessDate::on('2034-07-01'), 'TRF-USD-JUL'));

    // 5. Jul 5: Reverse Jun's 500.00 DOP receipt, Jun's 150.00 DOP supplier payment, and Jun's 20.00 DOP deposit (cross-month reversals!).
    $clock->day = '2034-07-05';
    $revReceiptReq = $receipts->requestReversal($uuid(), $junDopReceipt['id'], 1, 'Devolución en otro mes');
    $as($second, fn () => $approvals->decide($uuid(), $revReceiptReq['id'], 1, true));
    $revPayReq = $reversePayment($revPayment);
    $decide($reviewer, $revPayReq['id'], true);
    $revDepReq = $deposits->requestReversal($uuid(), $depToReverse['id'], 1, 'Reverso de depósito en julio');
    $as($second, fn () => $approvals->decide($uuid(), $revDepReq['id'], 1, true));

    // 6. Jul 10: Direct 69xx expense entry of type `expense` (credit cash_dop 75.00, debit 6991 75.00) + reversal of 25.00 expense on Jul 12.
    $sealDirect('2034-07-10', 'DIA/2034/90002', 'branch-a', [
        [$expense6991Id, '75.00', '0.00', 'Compra de papelería'],
        [$cashAId, '0.00', '75.00', 'Salida de caja por gasto'],
    ]);
    $expOrig2Id = $sealDirect('2034-07-10', 'DIA/2034/90003', 'branch-a', [
        [$expense6991Id, '25.00', '0.00', 'Viático reembolsable'],
        [$cashAId, '0.00', '25.00', 'Pago viático'],
    ]);
    $sealDirect('2034-07-12', 'DIA/2034/90004', 'branch-a', [
        [$cashAId, '25.00', '0.00', 'Reembolso de viático'],
        [$expense6991Id, '0.00', '25.00', 'Reverso gasto viático'],
    ], $expOrig2Id);

    // 7. Jul 14: Cash closing on branch-a DOP with a cash difference (faltante of 10.00 DOP), then reopen so branch-a stays open for runtime checks.
    $clock->day = '2034-07-14';
    $expectedCash = $boxesStore->balance(OPERATOR, 'branch-a', 'cash_dop', '2034-07-14');
    $countedCash = Cents::format(Cents::signed($expectedCash) - 1000);
    $closing = $closings->close($uuid(), new CashCount('branch-a', 'DOP', BusinessDate::on('2034-07-14'), $countedCash));
    $diffReq = $closings->requestAdjustment($uuid(), $closing['id'], 1, 'Faltante de prueba');
    $as($second, fn () => $approvals->decide($uuid(), $diffReq['id'], 1, true));
    $reopenCashReq = $closings->requestReopening($uuid(), $closing['id'], $closings->find($closing['id'])['revision'], 'Reabrir caja tras ajuste');
    $as($second, fn () => $approvals->decide($uuid(), $reopenCashReq['id'], 1, true));

    // 8. Jul 15: Apply the Jun 20 supplier advance (200.00 DOP) to a supplier bill, plus a pure non-cash USD sale on Jul 15 (rate 65.00) — NEITHER moves cash!
    $clock->day = '2034-07-15';
    $post->post($uuid(), new EntryDraft('sales', BusinessDate::on('2034-07-15'), 'USD', 'Venta USD sin movimiento de caja', [
        EntryLine::debit('receivable', '50.00', 'Por cobrar'),
        EntryLine::credit('income', '50.00', 'Ingreso'),
    ], 'branch-a'));
    $bill = $charge([$serve(['supplier' => $carrier, 'date' => '2034-07-15', 'amount' => '200.00'])], ['date' => '2034-07-15']);
    $beforeAppCash = $entries->cashFlow('2034-07-15', '2034-07-15', 'branch-a');
    $applyAdvance($advPayment, $bill, '200.00');
    $afterAppCash = $entries->cashFlow('2034-07-15', '2034-07-15', 'branch-a');
    check($afterAppCash === $beforeAppCash, 'Supplier advance application moves zero cash');

    // A. Verify exact match with independent line calculation across all periods, boundaries, and branch filters.
    foreach ([
        ['2034-06-01', '2034-06-30', null],
        ['2034-07-01', '2034-07-31', null],
        ['2034-06-01', '2034-07-31', null],
        ['2034-06-01', '2034-06-01', 'branch-a'],
        ['2034-07-05', '2034-07-05', 'branch-a'],
        ['2034-07-10', '2034-07-14', 'branch-a'],
        ['2034-06-01', '2034-07-31', 'branch-a'],
        ['2034-06-01', '2034-07-31', 'branch-b'],
        ['2020-01-01', '2020-12-31', null],
        ['2034-08-01', '2034-08-31', 'branch-a'], // carried-forward period with zero movements!
    ] as [$from, $to, $branch]) {
        $actual = $entries->cashFlow($from, $to, $branch);
        $expected = $independentCashFlow(OPERATOR, $branch, $from, $to);
        check($actual === $expected, 'Cash flow matches independent line sum for '.$from.'..'.$to.' branch='.($branch ?? 'all'));
        check($actual['balanced'] === true, 'Cash flow balanced for '.$from.'..'.$to.' branch='.($branch ?? 'all'));

        // Closing balance must equal the sum of asset_cash accounts on the balance sheet at `to` (for operator-wide or matching branch scope).
        $bs = $branch === null
            ? $entries->balanceSheet($to)
            : $as($branch === 'branch-a' ? $branchA : $branchB, fn () => $entries->balanceSheet($to));
        $bsCashCents = 0;
        foreach ($bs['assets']['accounts'] as $acc) {
            if (in_array($acc['role'], ['cash_dop', 'cash_usd', 'bank_dop', 'bank_usd'], true)) {
                $bsCashCents += Cents::signed($acc['amount']);
            }
        }
        check($actual['summary']['closing_balance'] === Cents::format($bsCashCents),
            'Cash flow closing_balance matches balance sheet cash at '.$to.' branch='.($branch ?? 'all'));
    }

    // B. Verify specific business assertions on July 2034 (branch-a):
    $july = $entries->cashFlow('2034-07-01', '2034-07-31', 'branch-a');
    $reasonsByKey = array_column($july['reasons'], null, 'reason');
    // Jul 1 USD receipt (+20 USD @ 62.50 = +1,250.00 DOP) minus Jul 5 DOP receipt reversal (-500.00 DOP) = +750.00 DOP inflows!
    check($reasonsByKey['customer_receipts']['inflows'] === '750.00'
        && $reasonsByKey['customer_receipts']['outflows'] === '0.00',
        'Cross-month receipt reversal reduces customer_receipts inflows rather than creating an outflow');
    // Jul 5 supplier payment reversal reduces supplier_payments outflows (-150.00 DOP) rather than creating an inflow!
    check($reasonsByKey['supplier_payments']['inflows'] === '0.00'
        && $reasonsByKey['supplier_payments']['outflows'] === '-150.00'
        && $reasonsByKey['supplier_payments']['net'] === '150.00',
        'Cross-month supplier payment reversal reduces supplier_payments outflows');
    // Direct 69xx expense: 75 + 25 - 25 reversal = 75.00 DOP outflow.
    check($reasonsByKey['expenses']['inflows'] === '0.00'
        && $reasonsByKey['expenses']['outflows'] === '75.00',
        'Direct 69xx expense accounts group under expenses and reversals reduce outflows');
    // Cash difference (faltante of 10.00 DOP):
    check($reasonsByKey['cash_differences']['inflows'] === '0.00'
        && $reasonsByKey['cash_differences']['outflows'] === '10.00'
        && $reasonsByKey['cash_differences']['net'] === '-10.00',
        'Cash closing faltante of 10.00 appears as 10.00 outflow and 0.00 inflow under cash_differences');

    // C. Verify USD book value is preserved (Jun 100 USD @ 60.00 = 6000 + Jul 20 USD @ 62.50 = 1250 -> 7250 DOP for 120 USD, NOT 120 * 65.00 = 7800):
    $junJul = $entries->cashFlow('2034-06-01', '2034-07-31', 'branch-a');
    $usdCash = array_values(array_filter($junJul['boxes'], static fn (array $b): bool => $b['type'] === 'cash' && $b['currency'] === 'USD'))[0];
    $usdBank = array_values(array_filter($junJul['boxes'], static fn (array $b): bool => $b['type'] === 'bank' && $b['currency'] === 'USD'))[0];
    check($usdCash['transfers'] === '-40.00' && $usdBank['transfers'] === '40.00', 'USD deposit moves from cash_usd to bank_usd in transfers');
    $usdNetDeltaDop = (Cents::signed($usdCash['book_closing_balance']) - Cents::signed($usdCash['book_opening_balance']))
        + (Cents::signed($usdBank['book_closing_balance']) - Cents::signed($usdBank['book_opening_balance']));
    check($usdNetDeltaDop === 725000,
        'USD period book value uses historical entry rates (6000 + 1250 = 7250 DOP) without re-converting at 65.00');
    check($junJul['summary']['transfers'] === '0.00', 'Deposits and deposit reversals sum to zero in business total');

    // D. Verify empty period & carried-forward period without movements:
    $empty = $entries->cashFlow('2020-01-01', '2020-12-31');
    check($empty['balanced'] === true && $empty['reasons'] === [] && $empty['boxes'] === []
        && $empty['summary'] === ['opening_balance' => '0.00', 'inflows' => '0.00', 'outflows' => '0.00', 'transfers' => '0.00', 'closing_balance' => '0.00'],
        'Period with no entries returns zero summary and empty lists');
    $carried = $entries->cashFlow('2034-08-01', '2034-08-31', 'branch-a');
    check($carried['balanced'] === true && $carried['reasons'] === []
        && $carried['summary']['inflows'] === '0.00' && $carried['summary']['outflows'] === '0.00'
        && $carried['summary']['opening_balance'] === $carried['summary']['closing_balance']
        && $carried['boxes'] !== [],
        'Carried-forward period with no movements preserves opening == closing balances');

    // E. Validation, branch scope, other operator isolation, and permissions:
    fails(fn () => $entries->cashFlow('2034-07-02', '2034-07-01'), InvalidArgumentException::class);
    fails(fn () => $entries->cashFlow('2034-06-30', '2034-07-01', 'INVALID!'), InvalidArgumentException::class);
    fails(fn () => $as($branchA, fn () => $entries->cashFlow('2034-06-01', '2034-07-31', 'branch-b')), AccessDenied::class);
    check($as($branchA, fn () => $entries->cashFlow('2034-06-01', '2034-07-31')) === $junJul, 'Branch-a member defaults to own branch');
    check($as($branchA, fn () => $entries->cashFlow('2034-06-01', '2034-07-31', 'branch-a')) === $junJul, 'Branch-a member may explicitly pass own branch');
    check($as($member(OTHER_OPERATOR), fn () => $entries->cashFlow('2034-06-01', '2034-07-31'))
        === $independentCashFlow(OTHER_OPERATOR, null, '2034-06-01', '2034-07-31'), 'Other operator cash flow isolated');
    fails(fn () => $as($member(OPERATOR, null, ['reservations.view']), fn () => $entries->cashFlow('2034-06-01', '2034-07-31')), AccessDenied::class);
    check($as($member(OPERATOR, null, ['finance.view']), fn () => $entries->cashFlow('2034-06-01', '2034-07-31', 'branch-a')) === $junJul, 'finance.view reads cash flow');

    // F. Mock unbalanced Ledger check (never hidden).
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
                return $this->inner->balanceSheet($companyId, $operatorId, $branchId, $asOf);
            }

            public function cashFlow(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array
            {
                return [
                    'balanced' => false,
                    'summary'  => ['opening_balance' => '0.00', 'inflows' => '100.00', 'outflows' => '0.00', 'transfers' => '0.00', 'closing_balance' => '90.00'],
                    'reasons'  => [['reason' => 'customer_receipts', 'inflows' => '100.00', 'outflows' => '0.00', 'net' => '100.00']],
                    'boxes'    => [],
                ];
            }

            public function streamExportLines(int $companyId, string $operatorId, ?string $branchId, string $from, string $to, ?string $journal, int $chunkSize, callable $onChunk): void {}
        },
    );
    check($unbalancedEntries->cashFlow('2034-06-01', '2034-07-31')['balanced'] === false, 'Unbalanced cash flow flag is surfaced');

    $clock->day = '2031-12-05';
})();
