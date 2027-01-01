<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure\Aureus;

use Apollo\Finance\Application\Ledger;
use Apollo\Finance\Application\LedgerPosting;
use Apollo\Finance\Domain\Cents;
use DateTimeImmutable;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Support\Carbon;
use RuntimeException;
use stdClass;
use Webkul\Account\AccountManager;
use Webkul\Account\Enums\AccountType;
use Webkul\Account\Enums\DisplayType;
use Webkul\Account\Enums\MoveState;
use Webkul\Account\Enums\MoveType;
use Webkul\Account\Models\Journal;
use Webkul\Account\Models\Move;
use Webkul\Account\Models\MoveLine;
use Webkul\Support\Enums\SequenceResetFrequency;
use Webkul\Support\Models\Currency;
use Webkul\Support\Services\SequenceService;

/**
 * Posts every Apollo document as an explicit journal entry. AureusERP recalculates and truncates the exchange
 * rate of its invoice types on each save, while it keeps the debit, credit and currency amounts of an entry.
 */
final readonly class AureusLedger implements Ledger
{
    public function __construct(private ConnectionInterface $database, private AccountManager $accounting) {}

    public function post(LedgerPosting $posting): array
    {
        if ($this->database->transactionLevel() === 0) {
            throw new RuntimeException('A ledger entry needs the transaction of its document.');
        }

        return BoundCompanyContext::during($posting->companyId, function () use ($posting): array {
            $journal = Journal::query()->findOrFail($posting->journalId);
            $currency = Currency::findByCode($posting->currency) ?? throw new RuntimeException('Unknown ledger currency.');
            $year = substr($posting->date, 0, 4);
            // The number is taken here, already posting. One sequence per year: the yearly reset of AureusERP
            // restarts the count, and repeats numbers, when entries of two years alternate.
            $number = SequenceService::nextFor($journal, 'apollo-'.$year, $posting->companyId, [
                'name'            => $journal->getAttribute('name').' '.$year, 'prefix' => $journal->getAttribute('code').'/'.$year.'/',
                'reset_frequency' => SequenceResetFrequency::NEVER,
            ], Carbon::parse($posting->date));
            $move = Move::query()->create([
                'move_type'  => MoveType::ENTRY, 'state' => MoveState::DRAFT, 'journal_id' => $journal->getKey(),
                'company_id' => $posting->companyId, 'currency_id' => $currency->getKey(), 'creator_id' => $posting->userId,
                'date'       => $posting->date, 'name' => $number, 'sequence_prefix' => $journal->getAttribute('code').'/'.$year,
                'reference'  => $posting->description,
            ]);
            foreach ($posting->lines as $line) {
                MoveLine::query()->create([
                    'move_id'      => (int) $move->getKey(), 'account_id' => $line['account_id'], 'name' => $line['label'],
                    'display_type' => DisplayType::PRODUCT, 'currency_id' => $currency->getKey(), 'creator_id' => $posting->userId,
                    'debit'        => Cents::format($line['debit']), 'credit' => Cents::format($line['credit']),
                    'balance'      => Cents::format($line['debit'] - $line['credit']), 'amount_currency' => Cents::format($line['amount']),
                ]);
            }
            $this->accounting->confirmMove($this->accounting->computeAccountMove($move->refresh()));
            $this->verify((int) $move->getKey(), $number, $posting);

            return ['move_id' => (int) $move->getKey(), 'number' => $number];
        });
    }

    public function read(int $companyId, array $moveIds): array
    {
        $moves = $this->database->table('accounts_account_moves')->where('company_id', $companyId)->whereIn('id', $moveIds)
            ->get(['id', 'name', 'reference'])->keyBy('id');
        $lines = $this->database->table('accounts_account_move_lines as line')->join('accounts_accounts as account', 'account.id', '=', 'line.account_id')
            ->where('line.company_id', $companyId)->whereIn('line.move_id', $moveIds)->orderBy('line.id')
            ->get(['line.move_id', 'line.account_id', 'account.code', 'account.name as account_name', 'line.name as label',
                $this->database->raw('round(line.debit, 2)::text AS debit'), $this->database->raw('round(line.credit, 2)::text AS credit'),
                $this->database->raw('round(line.amount_currency, 2)::text AS amount')])->groupBy('move_id');

        return $moves->map(static fn (stdClass $move): array => [
            'number' => $move->name, 'description' => $move->reference,
            'lines'  => array_values($lines[$move->id]->map(static fn (stdClass $line): array => [
                'account_id' => (int) $line->account_id, 'account_code' => $line->code, 'account_name' => $line->account_name,
                'label'      => $line->label, 'debit' => $line->debit, 'credit' => $line->credit, 'amount' => $line->amount,
            ])->all()),
        ])->all();
    }

    public function trialBalance(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array
    {
        $grouped = $this->groupedAccountsCte(<<<'SQL'
            coalesce(sum(round(l.debit, 2) - round(l.credit, 2)) FILTER (WHERE e.entry_date < ?), 0)::numeric(20,2) AS opening_balance,
            coalesce(sum(round(l.debit, 2)) FILTER (WHERE e.entry_date >= ?), 0)::numeric(20,2) AS debit,
            coalesce(sum(round(l.credit, 2)) FILTER (WHERE e.entry_date >= ?), 0)::numeric(20,2) AS credit,
            coalesce(sum(round(l.debit, 2) - round(l.credit, 2)), 0)::numeric(20,2) AS closing_balance
            SQL, hasFrom: false);
        $rows = $this->database->select(<<<SQL
            WITH {$grouped},
            active AS (
                SELECT
                    account_id,
                    account_role,
                    account_code,
                    account_name,
                    opening_balance,
                    debit,
                    credit,
                    closing_balance
                FROM grouped
                WHERE opening_balance <> 0 OR debit <> 0 OR credit <> 0 OR closing_balance <> 0
            )
            SELECT
                account_role,
                account_code,
                account_name,
                opening_balance::text AS opening_balance,
                debit::text AS debit,
                credit::text AS credit,
                closing_balance::text AS closing_balance,
                sum(opening_balance) OVER ()::numeric(20,2)::text AS total_opening_balance,
                sum(debit) OVER ()::numeric(20,2)::text AS total_debit,
                sum(credit) OVER ()::numeric(20,2)::text AS total_credit,
                sum(closing_balance) OVER ()::numeric(20,2)::text AS total_closing_balance,
                (
                    sum(debit) OVER () = sum(credit) OVER ()
                    AND sum(opening_balance) OVER () = 0
                    AND sum(closing_balance) OVER () = 0
                ) AS balanced
            FROM active
            ORDER BY account_code ASC NULLS LAST, account_id ASC
            SQL, [$from, $from, $from, $companyId, $operatorId, $to, $branchId, $branchId]);

        $summary = $rows[0] ?? null;

        return [
            'rows' => array_map(static fn (stdClass $row): array => [
                'account' => [
                    'role' => $row->account_role,
                    'code' => $row->account_code,
                    'name' => $row->account_name,
                ],
                'opening_balance' => $row->opening_balance,
                'debit'           => $row->debit,
                'credit'          => $row->credit,
                'closing_balance' => $row->closing_balance,
            ], $rows),
            'totals' => $summary === null ? [
                'opening_balance' => '0.00',
                'debit'           => '0.00',
                'credit'          => '0.00',
                'closing_balance' => '0.00',
            ] : [
                'opening_balance' => $summary->total_opening_balance,
                'debit'           => $summary->total_debit,
                'credit'          => $summary->total_credit,
                'closing_balance' => $summary->total_closing_balance,
            ],
            'balanced' => $summary === null ? true : (bool) $summary->balanced,
        ];
    }

    public function incomeStatement(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array
    {
        $grouped = $this->groupedAccountsCte(
            'coalesce(sum(round(l.debit, 2) - round(l.credit, 2)), 0)::numeric(20,2) AS debit_balance',
            hasFrom: true,
        );
        $income = self::sqlList([AccountType::INCOME]);
        $directCost = self::sqlList([AccountType::EXPENSE_DIRECT_COST]);
        $otherExpenses = self::sqlList([AccountType::EXPENSE, AccountType::EXPENSE_DEPRECIATION]);
        $otherIncome = self::sqlList([AccountType::INCOME_OTHER]);
        $balanceSheetTypes = self::sqlList([
            ...self::assetTypes(),
            ...self::liabilityTypes(),
            ...self::equityTypes(),
        ]);

        $rows = $this->database->select(<<<SQL
            WITH {$grouped},
            classified AS (
                SELECT
                    account_id,
                    account_role,
                    account_code,
                    account_name,
                    CASE
                        WHEN account_type IN ({$income}) THEN 'income'
                        WHEN account_type IN ({$directCost}) THEN 'direct_cost'
                        WHEN account_type IN ({$otherExpenses}) THEN 'other_expenses'
                        WHEN account_type IN ({$otherIncome}) THEN 'other_income'
                        WHEN account_type IN ({$balanceSheetTypes}) THEN NULL
                        ELSE 'unclassified'
                    END AS section,
                    CASE
                        WHEN account_type IN ({$income}, {$otherIncome}) THEN -debit_balance
                        ELSE debit_balance
                    END AS signed_amount
                FROM grouped
                WHERE debit_balance <> 0
            ),
            active AS (
                SELECT * FROM classified WHERE section IS NOT NULL
            )
            SELECT
                section,
                account_role,
                account_code,
                account_name,
                signed_amount::numeric(20,2)::text AS amount,
                coalesce(sum(signed_amount) FILTER (WHERE section = 'income') OVER (), 0)::numeric(20,2)::text AS income_subtotal,
                coalesce(sum(signed_amount) FILTER (WHERE section = 'direct_cost') OVER (), 0)::numeric(20,2)::text AS direct_cost_subtotal,
                (
                    coalesce(sum(signed_amount) FILTER (WHERE section = 'income') OVER (), 0)
                    - coalesce(sum(signed_amount) FILTER (WHERE section = 'direct_cost') OVER (), 0)
                )::numeric(20,2)::text AS gross_profit,
                coalesce(sum(signed_amount) FILTER (WHERE section = 'other_expenses') OVER (), 0)::numeric(20,2)::text AS other_expenses_subtotal,
                coalesce(sum(signed_amount) FILTER (WHERE section = 'other_income') OVER (), 0)::numeric(20,2)::text AS other_income_subtotal,
                (
                    coalesce(sum(signed_amount) FILTER (WHERE section = 'income') OVER (), 0)
                    - coalesce(sum(signed_amount) FILTER (WHERE section = 'direct_cost') OVER (), 0)
                    - coalesce(sum(signed_amount) FILTER (WHERE section = 'other_expenses') OVER (), 0)
                    + coalesce(sum(signed_amount) FILTER (WHERE section = 'other_income') OVER (), 0)
                )::numeric(20,2)::text AS net_income,
                coalesce(sum(signed_amount) FILTER (WHERE section = 'unclassified') OVER (), 0)::numeric(20,2)::text AS unclassified_subtotal
            FROM active
            ORDER BY account_code ASC NULLS LAST, account_id ASC
            SQL, [$companyId, $operatorId, $from, $to, $branchId, $branchId]);

        $buckets = ['income' => [], 'direct_cost' => [], 'other_expenses' => [], 'other_income' => [], 'unclassified' => []];
        foreach ($rows as $row) {
            $buckets[$row->section][] = self::reportAccount($row);
        }
        $summary = $rows[0] ?? null;

        return [
            'income'         => ['accounts' => $buckets['income'], 'subtotal' => $summary->income_subtotal ?? '0.00'],
            'direct_cost'    => ['accounts' => $buckets['direct_cost'], 'subtotal' => $summary->direct_cost_subtotal ?? '0.00'],
            'gross_profit'   => $summary->gross_profit ?? '0.00',
            'other_expenses' => ['accounts' => $buckets['other_expenses'], 'subtotal' => $summary->other_expenses_subtotal ?? '0.00'],
            'other_income'   => ['accounts' => $buckets['other_income'], 'subtotal' => $summary->other_income_subtotal ?? '0.00'],
            'net_income'     => $summary->net_income ?? '0.00',
            'unclassified'   => ['accounts' => $buckets['unclassified'], 'subtotal' => $summary->unclassified_subtotal ?? '0.00'],
        ];
    }

    public function balanceSheet(int $companyId, string $operatorId, ?string $branchId, string $asOf): array
    {
        $grouped = $this->groupedAccountsCte(
            'coalesce(sum(round(l.debit, 2) - round(l.credit, 2)), 0)::numeric(20,2) AS debit_balance',
            hasFrom: false,
        );
        $assets = self::sqlList(self::assetTypes());
        $liabilities = self::sqlList(self::liabilityTypes());
        $equity = self::sqlList(self::equityTypes());
        $pnl = self::sqlList([
            AccountType::INCOME,
            AccountType::INCOME_OTHER,
            AccountType::EXPENSE_DIRECT_COST,
            AccountType::EXPENSE,
            AccountType::EXPENSE_DEPRECIATION,
        ]);

        $rows = $this->database->select(<<<SQL
            WITH {$grouped},
            classified AS (
                SELECT
                    account_id,
                    account_role,
                    account_code,
                    account_name,
                    CASE
                        WHEN account_type IN ({$assets}) THEN 'assets'
                        WHEN account_type IN ({$liabilities}) THEN 'liabilities'
                        WHEN account_type IN ({$equity}) THEN 'equity'
                        WHEN account_type IN ({$pnl}) THEN 'accumulated_result'
                        ELSE 'unclassified'
                    END AS section,
                    CASE
                        WHEN account_type IN ({$liabilities}, {$equity}, {$pnl}) THEN -debit_balance
                        ELSE debit_balance
                    END AS signed_amount
                FROM grouped
                WHERE debit_balance <> 0
            )
            SELECT
                section,
                account_role,
                account_code,
                account_name,
                signed_amount::numeric(20,2)::text AS amount,
                coalesce(sum(signed_amount) FILTER (WHERE section = 'assets') OVER (), 0)::numeric(20,2)::text AS assets_subtotal,
                coalesce(sum(signed_amount) FILTER (WHERE section = 'liabilities') OVER (), 0)::numeric(20,2)::text AS liabilities_subtotal,
                coalesce(sum(signed_amount) FILTER (WHERE section = 'accumulated_result') OVER (), 0)::numeric(20,2)::text AS accumulated_result,
                (
                    coalesce(sum(signed_amount) FILTER (WHERE section = 'equity') OVER (), 0)
                    + coalesce(sum(signed_amount) FILTER (WHERE section = 'accumulated_result') OVER (), 0)
                )::numeric(20,2)::text AS equity_subtotal,
                (
                    coalesce(sum(signed_amount) FILTER (WHERE section = 'liabilities') OVER (), 0)
                    + coalesce(sum(signed_amount) FILTER (WHERE section = 'equity') OVER (), 0)
                    + coalesce(sum(signed_amount) FILTER (WHERE section = 'accumulated_result') OVER (), 0)
                )::numeric(20,2)::text AS liabilities_and_equity,
                coalesce(sum(signed_amount) FILTER (WHERE section = 'unclassified') OVER (), 0)::numeric(20,2)::text AS unclassified_subtotal,
                (
                    coalesce(sum(signed_amount) FILTER (WHERE section = 'assets') OVER (), 0)
                    = coalesce(sum(signed_amount) FILTER (WHERE section = 'liabilities') OVER (), 0)
                    + coalesce(sum(signed_amount) FILTER (WHERE section = 'equity') OVER (), 0)
                    + coalesce(sum(signed_amount) FILTER (WHERE section = 'accumulated_result') OVER (), 0)
                ) AS balanced
            FROM classified
            ORDER BY account_code ASC NULLS LAST, account_id ASC
            SQL, [$companyId, $operatorId, $asOf, $branchId, $branchId]);

        $buckets = ['assets' => [], 'liabilities' => [], 'equity' => [], 'unclassified' => []];
        foreach ($rows as $row) {
            if ($row->section !== 'accumulated_result') {
                $buckets[$row->section][] = self::reportAccount($row);
            }
        }
        $summary = $rows[0] ?? null;

        return [
            'balanced'             => $summary === null ? true : (bool) $summary->balanced,
            'assets'               => ['accounts' => $buckets['assets'], 'subtotal' => $summary->assets_subtotal ?? '0.00'],
            'liabilities'          => ['accounts' => $buckets['liabilities'], 'subtotal' => $summary->liabilities_subtotal ?? '0.00'],
            'equity'               => [
                'accounts'           => $buckets['equity'],
                'accumulated_result' => ['calculated' => true, 'amount' => $summary->accumulated_result ?? '0.00'],
                'subtotal'           => $summary->equity_subtotal ?? '0.00',
            ],
            'liabilities_and_equity' => $summary->liabilities_and_equity ?? '0.00',
            'unclassified'           => ['accounts' => $buckets['unclassified'], 'subtotal' => $summary->unclassified_subtotal ?? '0.00'],
        ];
    }

    public function cashFlow(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array
    {
        $rows = $this->database->select(<<<'SQL'
            WITH scoped_entries AS (
                SELECT
                    e.id AS entry_id,
                    e.move_id,
                    e.entry_date,
                    e.branch_id,
                    e.reverses_entry_id
                FROM apollo_finance_entries e
                JOIN accounts_account_moves m ON m.id = e.move_id AND m.company_id = ?
                WHERE e.operator_id = ?
                  AND e.entry_date <= ?
                  AND (?::text IS NULL OR e.branch_id = ?)
            ),
            entry_lines AS (
                SELECT
                    se.entry_id,
                    se.move_id,
                    se.entry_date,
                    se.reverses_entry_id,
                    l.id AS line_id,
                    l.account_id,
                    a.account_type,
                    fa.role AS account_role,
                    fa.branch_id AS account_branch_id,
                    fa.currency AS account_currency,
                    (round(l.debit, 2) - round(l.credit, 2))::numeric(20,2) AS net_dop,
                    round(l.amount_currency, 2)::numeric(20,2) AS net_cur
                FROM scoped_entries se
                JOIN accounts_account_move_lines l ON l.move_id = se.move_id AND l.company_id = ?
                JOIN accounts_accounts a ON a.id = l.account_id
                LEFT JOIN apollo_finance_accounts fa ON fa.operator_id = ? AND fa.account_id = a.id
            ),
            entry_stats AS (
                SELECT
                    entry_id,
                    count(*) FILTER (WHERE account_type = 'asset_cash') AS cash_line_count,
                    count(*) FILTER (WHERE account_type <> 'asset_cash') AS non_cash_count,
                    coalesce(sum(net_dop) FILTER (WHERE account_type = 'asset_cash' AND net_dop > 0), 0)::numeric(20,2) AS pos_dop,
                    coalesce(sum(-net_dop) FILTER (WHERE account_type = 'asset_cash' AND net_dop < 0), 0)::numeric(20,2) AS neg_dop
                FROM entry_lines
                GROUP BY entry_id
                HAVING count(*) FILTER (WHERE account_type = 'asset_cash') > 0
            ),
            orig_cash AS (
                SELECT
                    e.id AS entry_id,
                    coalesce(sum(round(l.debit, 2) - round(l.credit, 2)) FILTER (WHERE a.account_type = 'asset_cash'), 0)::numeric(20,2) AS orig_net_cash_dop
                FROM apollo_finance_entries e
                JOIN accounts_account_move_lines l ON l.move_id = e.move_id AND l.company_id = ?
                JOIN accounts_accounts a ON a.id = l.account_id
                WHERE e.operator_id = ?
                  AND e.id IN (SELECT DISTINCT se.reverses_entry_id FROM scoped_entries se WHERE se.reverses_entry_id IS NOT NULL)
                GROUP BY e.id
            ),
            box_balances AS (
                SELECT
                    el.account_id,
                    el.account_role,
                    el.account_branch_id,
                    el.account_currency,
                    coalesce(sum(el.net_cur) FILTER (WHERE el.entry_date < ?), 0)::numeric(20,2) AS opening_cur,
                    coalesce(sum(el.net_dop) FILTER (WHERE el.entry_date < ?), 0)::numeric(20,2) AS opening_dop,
                    coalesce(sum(el.net_cur), 0)::numeric(20,2) AS closing_cur,
                    coalesce(sum(el.net_dop), 0)::numeric(20,2) AS closing_dop
                FROM entry_lines el
                WHERE el.account_type = 'asset_cash'
                GROUP BY el.account_id, el.account_role, el.account_branch_id, el.account_currency
            ),
            period_cash_split AS (
                SELECT
                    el.account_id,
                    el.reverses_entry_id,
                    oc.orig_net_cash_dop,
                    el.net_cur,
                    el.net_dop,
                    CASE
                        WHEN es.non_cash_count = 0 THEN el.net_cur
                        WHEN es.pos_dop > 0 AND es.neg_dop > 0 THEN
                            CASE
                                WHEN el.net_dop > 0 THEN round(el.net_cur * least(es.pos_dop, es.neg_dop) / es.pos_dop, 2)
                                ELSE -round((-el.net_cur) * least(es.pos_dop, es.neg_dop) / es.neg_dop, 2)
                            END
                        ELSE 0::numeric(20,2)
                    END AS transfer_cur,
                    CASE
                        WHEN es.non_cash_count = 0 THEN el.net_dop
                        WHEN es.pos_dop > 0 AND es.neg_dop > 0 THEN
                            CASE
                                WHEN el.net_dop > 0 THEN round(el.net_dop * least(es.pos_dop, es.neg_dop) / es.pos_dop, 2)
                                ELSE -round((-el.net_dop) * least(es.pos_dop, es.neg_dop) / es.neg_dop, 2)
                            END
                        ELSE 0::numeric(20,2)
                    END AS transfer_dop
                FROM entry_lines el
                JOIN entry_stats es ON es.entry_id = el.entry_id
                LEFT JOIN orig_cash oc ON oc.entry_id = el.reverses_entry_id
                WHERE el.account_type = 'asset_cash'
                  AND el.entry_date >= ?
            ),
            period_cash_classified AS (
                SELECT
                    account_id,
                    reverses_entry_id,
                    orig_net_cash_dop,
                    transfer_cur,
                    transfer_dop,
                    (net_cur - transfer_cur)::numeric(20,2) AS biz_cur,
                    (net_dop - transfer_dop)::numeric(20,2) AS biz_dop
                FROM period_cash_split
            ),
            period_box_flows AS (
                SELECT
                    account_id,
                    coalesce(sum(CASE
                        WHEN reverses_entry_id IS NOT NULL AND orig_net_cash_dop > 0 THEN biz_cur
                        WHEN reverses_entry_id IS NOT NULL AND orig_net_cash_dop < 0 THEN 0::numeric(20,2)
                        WHEN biz_dop > 0 OR (biz_dop = 0 AND biz_cur > 0) THEN biz_cur
                        ELSE 0::numeric(20,2)
                    END), 0)::numeric(20,2) AS inflows_cur,
                    coalesce(sum(CASE
                        WHEN reverses_entry_id IS NOT NULL AND orig_net_cash_dop > 0 THEN 0::numeric(20,2)
                        WHEN reverses_entry_id IS NOT NULL AND orig_net_cash_dop < 0 THEN -biz_cur
                        WHEN biz_dop < 0 OR (biz_dop = 0 AND biz_cur < 0) THEN -biz_cur
                        ELSE 0::numeric(20,2)
                    END), 0)::numeric(20,2) AS outflows_cur,
                    coalesce(sum(transfer_cur), 0)::numeric(20,2) AS transfers_cur,
                    coalesce(sum(CASE
                        WHEN reverses_entry_id IS NOT NULL AND orig_net_cash_dop > 0 THEN biz_dop
                        WHEN reverses_entry_id IS NOT NULL AND orig_net_cash_dop < 0 THEN 0::numeric(20,2)
                        WHEN biz_dop > 0 OR (biz_dop = 0 AND biz_cur > 0) THEN biz_dop
                        ELSE 0::numeric(20,2)
                    END), 0)::numeric(20,2) AS inflows_dop,
                    coalesce(sum(CASE
                        WHEN reverses_entry_id IS NOT NULL AND orig_net_cash_dop > 0 THEN 0::numeric(20,2)
                        WHEN reverses_entry_id IS NOT NULL AND orig_net_cash_dop < 0 THEN -biz_dop
                        WHEN biz_dop < 0 OR (biz_dop = 0 AND biz_cur < 0) THEN -biz_dop
                        ELSE 0::numeric(20,2)
                    END), 0)::numeric(20,2) AS outflows_dop,
                    coalesce(sum(transfer_dop), 0)::numeric(20,2) AS transfers_dop
                FROM period_cash_classified
                GROUP BY account_id
            ),
            boxes_all AS (
                SELECT
                    bb.account_id,
                    bb.account_role,
                    bb.account_branch_id AS branch_id,
                    split_part(bb.account_role, '_', 1) AS box_type,
                    bb.account_currency AS currency,
                    bb.opening_cur,
                    coalesce(pbf.inflows_cur, 0)::numeric(20,2) AS inflows_cur,
                    coalesce(pbf.outflows_cur, 0)::numeric(20,2) AS outflows_cur,
                    coalesce(pbf.transfers_cur, 0)::numeric(20,2) AS transfers_cur,
                    bb.closing_cur,
                    bb.opening_dop,
                    coalesce(pbf.inflows_dop, 0)::numeric(20,2) AS inflows_dop,
                    coalesce(pbf.outflows_dop, 0)::numeric(20,2) AS outflows_dop,
                    coalesce(pbf.transfers_dop, 0)::numeric(20,2) AS transfers_dop,
                    bb.closing_dop
                FROM box_balances bb
                LEFT JOIN period_box_flows pbf ON pbf.account_id = bb.account_id
            ),
            boxes AS (
                SELECT *
                FROM boxes_all
                WHERE account_role IN ('cash_dop', 'cash_usd', 'bank_dop', 'bank_usd')
                  AND (
                    opening_cur <> 0 OR inflows_cur <> 0 OR outflows_cur <> 0 OR transfers_cur <> 0 OR closing_cur <> 0
                    OR opening_dop <> 0 OR inflows_dop <> 0 OR outflows_dop <> 0 OR transfers_dop <> 0 OR closing_dop <> 0
                  )
            ),
            period_reason_lines AS (
                SELECT
                    CASE
                        WHEN el.account_role IN ('customer_advances', 'receivable')
                          OR el.account_type = 'asset_receivable' THEN 'customer_receipts'
                        WHEN el.account_role IN ('supplier_advances', 'payable')
                          OR el.account_type = 'liability_payable' THEN 'supplier_payments'
                        WHEN el.account_type = 'expense' THEN 'expenses'
                        WHEN el.account_role = 'cash_difference' THEN 'cash_differences'
                        ELSE 'other'
                    END AS reason,
                    CASE
                        WHEN el.reverses_entry_id IS NOT NULL AND oc.orig_net_cash_dop > 0 THEN (-el.net_dop)
                        WHEN el.reverses_entry_id IS NOT NULL AND oc.orig_net_cash_dop < 0 THEN 0::numeric(20,2)
                        WHEN (-el.net_dop) > 0 THEN (-el.net_dop)
                        ELSE 0::numeric(20,2)
                    END AS inflows_dop,
                    CASE
                        WHEN el.reverses_entry_id IS NOT NULL AND oc.orig_net_cash_dop > 0 THEN 0::numeric(20,2)
                        WHEN el.reverses_entry_id IS NOT NULL AND oc.orig_net_cash_dop < 0 THEN el.net_dop
                        WHEN (-el.net_dop) < 0 THEN el.net_dop
                        ELSE 0::numeric(20,2)
                    END AS outflows_dop
                FROM entry_lines el
                JOIN entry_stats es ON es.entry_id = el.entry_id
                LEFT JOIN orig_cash oc ON oc.entry_id = el.reverses_entry_id
                WHERE el.account_type <> 'asset_cash'
                  AND el.entry_date >= ?
            ),
            reasons_agg AS (
                SELECT
                    reason,
                    coalesce(sum(inflows_dop), 0)::numeric(20,2) AS inflows_dop,
                    coalesce(sum(outflows_dop), 0)::numeric(20,2) AS outflows_dop,
                    (coalesce(sum(inflows_dop), 0) - coalesce(sum(outflows_dop), 0))::numeric(20,2) AS net_dop
                FROM period_reason_lines
                GROUP BY reason
                HAVING coalesce(sum(inflows_dop), 0) <> 0 OR coalesce(sum(outflows_dop), 0) <> 0
            ),
            summary_totals AS (
                SELECT
                    coalesce((SELECT sum(opening_dop) FROM boxes_all), 0)::numeric(20,2) AS opening_dop,
                    coalesce((SELECT sum(inflows_dop) FROM boxes_all), 0)::numeric(20,2) AS inflows_dop,
                    coalesce((SELECT sum(outflows_dop) FROM boxes_all), 0)::numeric(20,2) AS outflows_dop,
                    coalesce((SELECT sum(transfers_dop) FROM boxes_all), 0)::numeric(20,2) AS transfers_dop,
                    coalesce((SELECT sum(closing_dop) FROM boxes_all), 0)::numeric(20,2) AS closing_dop,
                    coalesce((SELECT sum(opening_dop) FROM boxes), 0)::numeric(20,2) AS boxes_opening_dop,
                    coalesce((SELECT sum(inflows_dop) FROM boxes), 0)::numeric(20,2) AS boxes_inflows_dop,
                    coalesce((SELECT sum(outflows_dop) FROM boxes), 0)::numeric(20,2) AS boxes_outflows_dop,
                    coalesce((SELECT sum(transfers_dop) FROM boxes), 0)::numeric(20,2) AS boxes_transfers_dop,
                    coalesce((SELECT sum(closing_dop) FROM boxes), 0)::numeric(20,2) AS boxes_closing_dop,
                    coalesce((SELECT sum(inflows_dop) FROM reasons_agg), 0)::numeric(20,2) AS reasons_inflows_dop,
                    coalesce((SELECT sum(outflows_dop) FROM reasons_agg), 0)::numeric(20,2) AS reasons_outflows_dop,
                    coalesce((SELECT bool_and(
                        opening_cur + inflows_cur - outflows_cur + transfers_cur = closing_cur
                        AND opening_dop + inflows_dop - outflows_dop + transfers_dop = closing_dop
                    ) FROM boxes), true) AS boxes_balanced
            )
            SELECT
                'summary'::text AS row_kind,
                NULL::text AS reason,
                NULL::text AS branch_id,
                NULL::text AS box_type,
                NULL::text AS currency,
                opening_dop::text AS opening_cur,
                inflows_dop::text AS inflows_cur,
                outflows_dop::text AS outflows_cur,
                transfers_dop::text AS transfers_cur,
                closing_dop::text AS closing_cur,
                opening_dop::text AS opening_dop,
                inflows_dop::text AS inflows_dop,
                outflows_dop::text AS outflows_dop,
                transfers_dop::text AS transfers_dop,
                closing_dop::text AS closing_dop,
                (
                    opening_dop + inflows_dop - outflows_dop = closing_dop
                    AND transfers_dop = 0
                    AND inflows_dop = reasons_inflows_dop
                    AND outflows_dop = reasons_outflows_dop
                    AND opening_dop = boxes_opening_dop
                    AND inflows_dop = boxes_inflows_dop
                    AND outflows_dop = boxes_outflows_dop
                    AND transfers_dop = boxes_transfers_dop
                    AND closing_dop = boxes_closing_dop
                    AND boxes_balanced
                ) AS balanced,
                0 AS sort_group,
                0 AS sort_order,
                ''::text AS sort_branch,
                ''::text AS sort_type,
                ''::text AS sort_currency
            FROM summary_totals
            UNION ALL
            SELECT
                'reason'::text,
                reason,
                NULL::text,
                NULL::text,
                NULL::text,
                NULL::text,
                NULL::text,
                NULL::text,
                NULL::text,
                NULL::text,
                NULL::text,
                inflows_dop::text,
                outflows_dop::text,
                net_dop::text,
                NULL::text,
                true,
                1,
                CASE reason
                    WHEN 'customer_receipts' THEN 1
                    WHEN 'supplier_payments' THEN 2
                    WHEN 'expenses' THEN 3
                    WHEN 'cash_differences' THEN 4
                    ELSE 5
                END,
                '',
                '',
                ''
            FROM reasons_agg
            UNION ALL
            SELECT
                'box'::text,
                NULL::text,
                branch_id,
                box_type,
                currency,
                opening_cur::text,
                inflows_cur::text,
                outflows_cur::text,
                transfers_cur::text,
                closing_cur::text,
                opening_dop::text,
                inflows_dop::text,
                outflows_dop::text,
                transfers_dop::text,
                closing_dop::text,
                true,
                2,
                0,
                branch_id,
                box_type,
                currency
            FROM boxes
            ORDER BY sort_group ASC, sort_order ASC, sort_branch ASC, sort_type DESC, sort_currency ASC
            SQL, [$companyId, $operatorId, $to, $branchId, $branchId, $companyId, $operatorId, $companyId, $operatorId, $from, $from, $from, $from]);

        $summaryRow = $rows[0];
        $reasons = [];
        $boxes = [];
        foreach ($rows as $row) {
            if ($row->row_kind === 'reason') {
                $reasons[] = [
                    'reason'   => $row->reason,
                    'inflows'  => $row->inflows_dop,
                    'outflows' => $row->outflows_dop,
                    'net'      => $row->transfers_dop,
                ];
            } elseif ($row->row_kind === 'box') {
                $boxes[] = [
                    'branch_id'            => $row->branch_id,
                    'type'                 => $row->box_type,
                    'currency'             => $row->currency,
                    'opening_balance'      => $row->opening_cur,
                    'inflows'              => $row->inflows_cur,
                    'outflows'             => $row->outflows_cur,
                    'transfers'            => $row->transfers_cur,
                    'closing_balance'      => $row->closing_cur,
                    'book_opening_balance' => $row->opening_dop,
                    'book_inflows'         => $row->inflows_dop,
                    'book_outflows'        => $row->outflows_dop,
                    'book_transfers'       => $row->transfers_dop,
                    'book_closing_balance' => $row->closing_dop,
                ];
            }
        }

        return [
            'balanced' => (bool) $summaryRow->balanced,
            'summary'  => [
                'opening_balance' => $summaryRow->opening_dop,
                'inflows'         => $summaryRow->inflows_dop,
                'outflows'        => $summaryRow->outflows_dop,
                'transfers'       => $summaryRow->transfers_dop,
                'closing_balance' => $summaryRow->closing_dop,
            ],
            'reasons' => $reasons,
            'boxes'   => $boxes,
        ];
    }

    /** Shared sealed-entry per-account aggregation CTE across trial balance, income statement and balance sheet. */
    private function groupedAccountsCte(string $aggregatesSql, bool $hasFrom): string
    {
        $fromFilter = $hasFrom ? "\n                  AND e.entry_date >= ?" : '';

        return <<<SQL
            grouped AS (
                SELECT
                    a.id AS account_id,
                    fa.role AS account_role,
                    a.code AS account_code,
                    a.name AS account_name,
                    a.account_type AS account_type,
                    {$aggregatesSql}
                FROM apollo_finance_entries e
                JOIN accounts_account_moves m ON m.id = e.move_id AND m.company_id = ?
                JOIN accounts_account_move_lines l ON l.move_id = m.id AND l.company_id = m.company_id
                JOIN accounts_accounts a ON a.id = l.account_id
                LEFT JOIN apollo_finance_accounts fa ON fa.operator_id = e.operator_id AND fa.account_id = a.id
                WHERE e.operator_id = ?{$fromFilter}
                  AND e.entry_date <= ?
                  AND (?::text IS NULL OR e.branch_id = ?)
                GROUP BY a.id, fa.role, a.code, a.name, a.account_type
            )
            SQL;
    }

    /** @return array{role: ?string, code: ?string, name: string, amount: string} */
    private static function reportAccount(stdClass $row): array
    {
        return [
            'role'   => $row->account_role,
            'code'   => $row->account_code,
            'name'   => $row->account_name,
            'amount' => $row->amount,
        ];
    }

    /** @param list<AccountType> $types */
    private static function sqlList(array $types): string
    {
        return implode(', ', array_map(static fn (AccountType $type): string => "'".$type->value."'", $types));
    }

    /** @return list<AccountType> */
    private static function assetTypes(): array
    {
        return [
            AccountType::ASSET_RECEIVABLE,
            AccountType::ASSET_CASH,
            AccountType::ASSET_CURRENT,
            AccountType::ASSET_NON_CURRENT,
            AccountType::ASSET_PREPAYMENTS,
            AccountType::ASSET_FIXED,
        ];
    }

    /** @return list<AccountType> */
    private static function liabilityTypes(): array
    {
        return [
            AccountType::LIABILITY_PAYABLE,
            AccountType::LIABILITY_CREDIT_CARD,
            AccountType::LIABILITY_CURRENT,
            AccountType::LIABILITY_NON_CURRENT,
        ];
    }

    /** @return list<AccountType> */
    private static function equityTypes(): array
    {
        return [AccountType::EQUITY, AccountType::EQUITY_UNAFFECTED];
    }

    public function streamExportLines(int $companyId, string $operatorId, ?string $branchId, string $from, string $to, ?string $journal, int $chunkSize, callable $onChunk): void
    {
        $cursorDate = null;
        $cursorNumber = null;
        $cursorLineId = null;

        while (true) {
            $rows = $this->database->select(<<<'SQL'
                SELECT e.number, e.entry_date::text AS entry_date, e.journal, e.branch_id,
                    m.reference AS description, a.code AS account_code, a.name AS account_name,
                    l.name AS label, round(l.debit, 2)::numeric(20,2)::text AS debit, round(l.credit, 2)::numeric(20,2)::text AS credit,
                    e.currency, round(l.amount_currency, 2)::numeric(20,2)::text AS amount, e.rate::text AS rate,
                    l.id AS line_id
                FROM apollo_finance_entries e
                JOIN accounts_account_moves m ON m.id = e.move_id AND m.company_id = ?
                JOIN accounts_account_move_lines l ON l.move_id = m.id AND l.company_id = m.company_id
                JOIN accounts_accounts a ON a.id = l.account_id
                WHERE e.operator_id = ?
                  AND e.entry_date >= ?
                  AND e.entry_date <= ?
                  AND (?::text IS NULL OR e.branch_id = ?)
                  AND (?::text IS NULL OR e.journal = ?)
                  AND (?::date IS NULL OR (e.entry_date, e.number, l.id) > (?::date, ?::text, ?::bigint))
                ORDER BY e.entry_date ASC, e.number ASC, l.id ASC
                LIMIT ?
                SQL, [$companyId, $operatorId, $from, $to, $branchId, $branchId, $journal, $journal, $cursorDate, $cursorDate, $cursorNumber, $cursorLineId, $chunkSize]);

            if ($rows === []) {
                break;
            }

            $onChunk(array_map(static fn (stdClass $row): array => [
                'number'       => $row->number,
                'entry_date'   => $row->entry_date,
                'journal'      => $row->journal,
                'branch_id'    => $row->branch_id,
                'description'  => (string) ($row->description ?? ''),
                'account_code' => $row->account_code,
                'account_name' => $row->account_name,
                'label'        => (string) ($row->label ?? ''),
                'debit'        => $row->debit,
                'credit'       => $row->credit,
                'currency'     => $row->currency,
                'amount'       => $row->amount,
                'rate'         => $row->rate,
            ], $rows));

            if (count($rows) < $chunkSize) {
                break;
            }

            $last = $rows[array_key_last($rows)];
            $cursorDate = $last->entry_date;
            $cursorNumber = $last->number;
            $cursorLineId = (int) $last->line_id;
        }
    }

    /** AureusERP recomputes the move while posting it, so what was stored is compared with what was asked. */
    private function verify(int $moveId, string $number, LedgerPosting $posting): void
    {
        $stored = $this->read($posting->companyId, [$moveId])[$moveId] ?? null;
        $move = Move::query()->findOrFail($moveId);
        $expected = array_map(static fn (array $line): array => [$line['account_id'], $line['label'],
            Cents::format($line['debit']), Cents::format($line['credit']), Cents::format($line['amount'])], $posting->lines);
        $actual = array_map(static fn (array $line): array => [$line['account_id'], $line['label'], $line['debit'], $line['credit'], $line['amount']],
            $stored['lines'] ?? []);
        if ($actual !== $expected || $stored['number'] !== $number || $move->getAttribute('state') !== MoveState::POSTED
            || (int) $move->getAttribute('journal_id') !== $posting->journalId
            || (new DateTimeImmutable((string) $move->getAttribute('date')))->format('Y-m-d') !== $posting->date) {
            throw new RuntimeException('The ledger did not store the requested entry.');
        }
    }
}
