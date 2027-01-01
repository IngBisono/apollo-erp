<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Application\OperationLog;
use Apollo\Finance\Application\ReceivableStore;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use stdClass;

final readonly class PostgresReceivableStore implements ReceivableStore
{
    /** Days since the due date of each invoice. */
    private const BUCKETS = [
        'not_due'      => '<= 0',
        'days_1_30'    => 'BETWEEN 1 AND 30',
        'days_31_60'   => 'BETWEEN 31 AND 60',
        'days_61_90'   => 'BETWEEN 61 AND 90',
        'days_over_90' => '> 90',
    ];

    public function __construct(private ConnectionInterface $database) {}

    public function invoices(string $operator, ?string $branchId, string $today, array $filters, int $page): array
    {
        $query = $this->balances($operator, $branchId, $filters);
        PostgresOperationLog::betweenDates($query, 'invoice_date', $filters);
        if (isset($filters['invoice_id'])) {
            $query->where('id', $filters['invoice_id']);
        }
        if (isset($filters['status'])) {
            $query->where('balance', $filters['status'] === 'open' ? '>' : '=', 0);
        }
        if (isset($filters['overdue'])) {
            if ($filters['overdue'] === 'true') {
                $query->where('balance', '>', 0)->where('due_date', '<', $today);
            } else {
                $query->where(static fn (Builder $nested): Builder => $nested->where('balance', '=', 0)->orWhere('due_date', '>=', $today));
            }
        }
        $rows = $query->select('*')
            ->selectRaw('CASE WHEN balance > 0 AND due_date < ?::date THEN (?::date - due_date)::integer ELSE 0 END AS days_overdue', [$today, $today])
            ->orderByDesc('invoice_date')->orderByDesc('number')->offset(($page - 1) * OperationLog::PAGE_SIZE)->limit(OperationLog::PAGE_SIZE + 1)->get();

        return PostgresOperationLog::page($rows->map(static fn (stdClass $row): array => [
            'invoice_id'      => $row->id,
            'number'          => $row->number,
            'invoice_date'    => $row->invoice_date,
            'due_date'        => $row->due_date,
            'days_overdue'    => (int) $row->days_overdue,
            'branch_id'       => $row->branch_id,
            'customer'        => self::customer($row),
            'currency'        => $row->currency,
            'total_amount'    => $row->total_amount,
            'credited_amount' => $row->credited,
            'applied_amount'  => $row->applied,
            'balance'         => $row->balance,
            'status'          => $row->balance === '0.00' ? 'settled' : 'open',
        ])->all(), $page);
    }

    public function movements(string $operator, ?string $branchId, array $filters, int $page): array
    {
        [$source, $bindings] = $this->documents($operator, $branchId, $filters);
        $query = $this->database->table(static fn (Builder $documents): Builder => $documents->fromRaw("({$source}) document", $bindings)
            ->select('*')->selectRaw('sum(amount) OVER (ORDER BY movement_date, move_id)::text AS balance'), 'movement');
        PostgresOperationLog::betweenDates($query, 'movement_date', $filters);
        $rows = $query->orderByDesc('movement_date')->orderByDesc('move_id')->offset(($page - 1) * OperationLog::PAGE_SIZE)->limit(OperationLog::PAGE_SIZE + 1)->get();

        return PostgresOperationLog::page($rows->map(static fn (stdClass $row): array => [
            'type' => $row->type, 'id' => $row->id, 'number' => $row->number, 'date' => $row->movement_date, 'amount' => $row->amount, 'balance' => $row->balance,
        ])->all(), $page);
    }

    public function summary(string $operator, ?string $branchId, string $today, array $filters): array
    {
        [$source, $bindings] = $this->documents($operator, $branchId, $filters);
        $totals = (array) $this->database->selectOne(<<<SQL
            SELECT coalesce(sum(amount) FILTER (WHERE type = 'invoice'), 0)::numeric(20,2)::text AS invoiced, coalesce(-sum(amount) FILTER (WHERE type = 'credit_note'), 0)::numeric(20,2)::text AS credited,
                coalesce(-sum(amount) FILTER (WHERE type IN ('receipt', 'receipt_reversal')), 0)::numeric(20,2)::text AS received, coalesce(sum(amount), 0)::numeric(20,2)::text AS balance
                FROM ({$source}) document
            SQL, $bindings);
        $receipts = $this->database->table('apollo_finance_receipts as receipt')->where('receipt.operator_id', $operator)->where('receipt.currency', $filters['currency'])
            ->when($branchId !== null, static fn (Builder $query): Builder => $query->where('receipt.branch_id', $branchId));
        self::ofCustomer($receipts, $filters, 'receipt.');

        return [...$totals,
            'receivable' => $this->balances($operator, $branchId, $filters)->selectRaw('coalesce(sum(balance), 0)::numeric(20,2)::text AS total')->value('total'),
            'overdue'    => $this->balances($operator, $branchId, $filters)->where('due_date', '<', $today)->selectRaw('coalesce(sum(balance), 0)::numeric(20,2)::text AS total')->value('total'),
            'unapplied'  => $receipts->selectRaw('coalesce(sum('.PostgresReceiptStore::UNAPPLIED.'), 0)::numeric(20,2)::text AS total')->value('total'),
        ];
    }

    public function aging(string $operator, ?string $branchId, string $today, array $filters, int $page): array
    {
        [$sums, $days, $amounts] = self::agingParts($today);
        $open = fn (): Builder => $this->balances($operator, $branchId, $filters)->where('balance', '>', 0);
        $rows = $open()->groupBy('agency_id', 'reservation_id', 'currency')
            ->selectRaw('agency_id, reservation_id, currency, (array_agg(customer_name ORDER BY invoice_date DESC, number DESC))[1] AS customer_name, '.$sums, $days)
            ->orderBy('currency')->orderByRaw('sum(balance) DESC')->orderByRaw('coalesce(agency_id, reservation_id)')
            ->offset(($page - 1) * OperationLog::PAGE_SIZE)->limit(OperationLog::PAGE_SIZE + 1)->get();

        return [...PostgresOperationLog::page($rows->map(static fn (stdClass $row): array => ['customer' => self::customer($row), 'currency' => $row->currency, ...$amounts($row)])->all(), $page),
            'totals' => $open()->groupBy('currency')->orderBy('currency')->selectRaw('currency, '.$sums, $days)->get()->map(static fn (stdClass $row): array => ['currency' => $row->currency, ...$amounts($row)])->all()];
    }

    /** @return array{string, list<string>, callable(stdClass): array<string, string>} */
    private static function agingParts(string $today): array
    {
        $sums = implode(', ', array_map(static fn (string $bucket, string $days): string => "coalesce(sum(balance) FILTER (WHERE ?::date - due_date {$days}), 0)::numeric(20,2)::text AS {$bucket}",
            array_keys(self::BUCKETS), self::BUCKETS)).', sum(balance)::numeric(20,2)::text AS total';
        $days = array_fill(0, count(self::BUCKETS), $today);
        $amounts = static fn (stdClass $row): array => array_intersect_key((array) $row, [...self::BUCKETS, 'total' => true]);

        return [$sums, $days, $amounts];
    }

    /** Every invoice with what was credited, what was paid and what is left. */
    private function balances(string $operator, ?string $branchId, array $filters): Builder
    {
        $parts = $this->database->table('apollo_finance_invoices as invoice')
            ->join('apollo_finance_entries as entry', static function ($join): void {
                $join->on('entry.operator_id', '=', 'invoice.operator_id')->on('entry.id', '=', 'invoice.entry_id');
            })
            ->where('invoice.operator_id', $operator)
            ->when($branchId !== null, static fn (Builder $query): Builder => $query->where('invoice.branch_id', $branchId))
            ->select(['invoice.id', 'invoice.agency_id', 'invoice.reservation_id', 'invoice.customer_name', 'invoice.branch_id', 'invoice.currency', 'invoice.invoice_date', 'invoice.due_date', 'invoice.total_amount', 'entry.number'])
            ->selectRaw(<<<'SQL'
                (SELECT coalesce(sum(c.total_amount), 0)::numeric(20,2) FROM apollo_finance_credit_note_lines c WHERE c.operator_id = invoice.operator_id AND c.invoice_id = invoice.id) AS credited,
                (SELECT coalesce(sum(a.amount), 0)::numeric(20,2) FROM apollo_finance_receipt_applications a WHERE a.operator_id = invoice.operator_id AND a.invoice_id = invoice.id)
                    - (SELECT coalesce(sum(r.amount), 0)::numeric(20,2) FROM apollo_finance_receipt_releases r WHERE r.operator_id = invoice.operator_id AND r.invoice_id = invoice.id) AS applied
                SQL);
        self::ofCustomer($parts, $filters, 'invoice.');
        if (isset($filters['currency'])) {
            $parts->where('invoice.currency', $filters['currency']);
        }

        return $this->database->table($this->database->table($parts, 'part')->select('*')->selectRaw('total_amount - credited - applied AS balance'), 'receivable');
    }

    /** What changes the debt of one customer in one currency. Applying a receipt does not. @return array{string, list<string>} */
    private function documents(string $operator, ?string $branchId, array $filters): array
    {
        [$column, $customer] = isset($filters['agency_id']) ? ['agency_id', $filters['agency_id']] : ['reservation_id', $filters['reservation_id']];
        $branch = $branchId === null ? '' : ' AND d.branch_id = ?';
        $own = [$operator, $customer, $filters['currency'], ...($branchId === null ? [] : [$branchId])];
        $where = "WHERE d.operator_id = ? AND d.{$column} = ? AND d.currency = ?{$branch}";
        $entry = static fn (string $record): string => "JOIN apollo_finance_entries e ON e.operator_id = {$record}.operator_id AND e.id = {$record}.entry_id";

        return [<<<SQL
            SELECT 'invoice' AS type, d.id, e.number, e.move_id, d.invoice_date AS movement_date, d.total_amount AS amount FROM apollo_finance_invoices d {$entry('d')} {$where}
            UNION ALL SELECT 'credit_note', d.id, e.number, e.move_id, d.note_date, -d.total_amount FROM apollo_finance_credit_notes d {$entry('d')} {$where}
            UNION ALL SELECT 'receipt', d.id, e.number, e.move_id, d.receipt_date, -d.amount FROM apollo_finance_receipts d {$entry('d')} {$where}
            UNION ALL SELECT 'receipt_reversal', d.id, e.number, e.move_id, r.reversal_date, d.amount FROM apollo_finance_receipts d
                JOIN apollo_finance_receipt_reversals r ON r.operator_id = d.operator_id AND r.receipt_id = d.id {$entry('r')} {$where}
            SQL, [...$own, ...$own, ...$own, ...$own]];
    }

    private static function ofCustomer(Builder $query, array $filters, string $table): void
    {
        foreach (['agency_id', 'reservation_id'] as $field) {
            if (isset($filters[$field])) {
                $query->where($table.$field, $filters[$field]);
            }
        }
    }

    private static function customer(stdClass $row): array
    {
        return ['type' => $row->agency_id === null ? 'holder' : 'agency', 'agency_id' => $row->agency_id, 'reservation_id' => $row->reservation_id, 'name' => $row->customer_name];
    }
}
