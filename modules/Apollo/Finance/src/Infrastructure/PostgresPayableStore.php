<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Application\OperationLog;
use Apollo\Finance\Application\PayableStore;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use stdClass;

final readonly class PostgresPayableStore implements PayableStore
{
    /** Days since the date of the supplier invoice. Payables keep invoice-date aging unchanged. */
    private const BUCKETS = ['days_0_30' => '<= 30', 'days_31_60' => 'BETWEEN 31 AND 60', 'days_61_90' => 'BETWEEN 61 AND 90', 'days_over_90' => '> 90'];

    public function __construct(private ConnectionInterface $database) {}

    public function invoices(string $operator, ?string $branchId, array $filters, int $page): array
    {
        $query = $this->balances($operator, $branchId, $filters);
        PostgresOperationLog::betweenDates($query, 'invoice_date', $filters);
        if (isset($filters['invoice_id'])) {
            $query->where('id', $filters['invoice_id']);
        }
        if (isset($filters['status'])) {
            $query->where('balance', $filters['status'] === 'open' ? '>' : '=', 0);
        }
        $rows = $query->orderByDesc('invoice_date')->orderByDesc('registered_at')->orderBy('id')
            ->offset(($page - 1) * OperationLog::PAGE_SIZE)->limit(OperationLog::PAGE_SIZE + 1)->get();

        return PostgresOperationLog::page($rows->map(static fn (stdClass $row): array => [
            'invoice_id'            => $row->id,
            'number'                => $row->number,
            'entry_number'          => $row->entry_number,
            'invoice_date'          => $row->invoice_date,
            'branch_id'             => $row->branch_id,
            'supplier'              => ['id' => $row->supplier_id, 'name' => $row->supplier_name],
            'currency'              => $row->currency,
            'total_amount'          => $row->total_amount,
            'paid_amount'           => $row->paid,
            'pending_amount'        => $row->pending,
            'balance'               => $row->balance,
            'status'                => $row->balance === '0.00' ? 'settled' : 'open',
            'registered_by_user_id' => (int) $row->registered_by_user_id,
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
            'type' => $row->type, 'id' => $row->id, 'number' => $row->number, 'document' => $row->document, 'date' => $row->movement_date, 'amount' => $row->amount, 'balance' => $row->balance,
        ])->all(), $page);
    }

    public function summary(string $operator, ?string $branchId, array $filters): array
    {
        [$source, $bindings] = $this->documents($operator, $branchId, $filters);
        $totals = (array) $this->database->selectOne(<<<SQL
            SELECT coalesce(sum(amount) FILTER (WHERE type = 'invoice'), 0)::numeric(20,2)::text AS invoiced,
                coalesce(-sum(amount) FILTER (WHERE type = 'invoice_void'), 0)::numeric(20,2)::text AS voided,
                coalesce(-sum(amount) FILTER (WHERE type IN ('payment', 'payment_reversal')), 0)::numeric(20,2)::text AS paid,
                coalesce(sum(amount), 0)::numeric(20,2)::text AS balance
                FROM ({$source}) document
            SQL, $bindings);
        $unapplied = $this->database->table('apollo_finance_supplier_payments as payment')
            ->join('apollo_finance_supplier_payment_postings as posting', static function ($join): void {
                $join->on('posting.operator_id', '=', 'payment.operator_id')->on('posting.payment_id', '=', 'payment.id');
            })
            ->leftJoin('apollo_finance_supplier_payment_reversals as reversal', static function ($join): void {
                $join->on('reversal.operator_id', '=', 'payment.operator_id')->on('reversal.payment_id', '=', 'payment.id');
            })
            ->where('payment.operator_id', $operator)->where('payment.supplier_id', $filters['supplier_id'])->where('payment.currency', $filters['currency'])
            ->whereNull('reversal.entry_id')
            ->when($branchId !== null, static fn (Builder $query): Builder => $query->where('payment.branch_id', $branchId)->where('payment.cross_branch', false)->whereRaw('apollo_finance_local_payment(payment.operator_id, payment.id, payment.branch_id)'))
            ->selectRaw(<<<'SQL'
                coalesce(sum(payment.amount - coalesce((SELECT sum(a.amount) FROM apollo_finance_supplier_active a
                    WHERE a.operator_id = payment.operator_id AND a.payment_id = payment.id), 0)), 0)::numeric(20,2)::text AS total
                SQL)
            ->value('total');

        return [...$totals, 'payable' => $this->balances($operator, $branchId, $filters)->selectRaw('coalesce(sum(balance), 0)::numeric(20,2)::text AS total')->value('total'),
            'unapplied'               => $unapplied];
    }

    public function aging(string $operator, ?string $branchId, string $today, array $filters, int $page): array
    {
        [$sums, $days, $amounts] = self::agingParts($today);
        $open = fn (): Builder => $this->balances($operator, $branchId, $filters)->where('balance', '>', 0);
        $rows = $open()->groupBy('supplier_id', 'currency')
            ->selectRaw('supplier_id, currency, (array_agg(supplier_name ORDER BY invoice_date DESC, registered_at DESC, id))[1] AS supplier_name, '.$sums, $days)
            ->orderBy('currency')->orderByRaw('sum(balance) DESC')->orderBy('supplier_id')
            ->offset(($page - 1) * OperationLog::PAGE_SIZE)->limit(OperationLog::PAGE_SIZE + 1)->get();

        return [...PostgresOperationLog::page($rows->map(static fn (stdClass $row): array => [
            'supplier' => ['id' => $row->supplier_id, 'name' => $row->supplier_name], 'currency' => $row->currency, ...$amounts($row),
        ])->all(), $page),
            'totals' => $open()->groupBy('currency')->orderBy('currency')->selectRaw('currency, '.$sums, $days)->get()
                ->map(static fn (stdClass $row): array => ['currency' => $row->currency, ...$amounts($row)])->all()];
    }

    /** @return array{string, list<string>, callable(stdClass): array<string, string>} */
    private static function agingParts(string $today): array
    {
        $sums = implode(', ', array_map(static fn (string $bucket, string $days): string => "coalesce(sum(balance) FILTER (WHERE ?::date - invoice_date {$days}), 0)::numeric(20,2)::text AS {$bucket}",
            array_keys(self::BUCKETS), self::BUCKETS)).', sum(balance)::numeric(20,2)::text AS total';
        $days = array_fill(0, count(self::BUCKETS), $today);
        $amounts = static fn (stdClass $row): array => array_intersect_key((array) $row, [...self::BUCKETS, 'total' => true]);

        return [$sums, $days, $amounts];
    }

    /** Registered, non-voided supplier invoices with paid, pending decision and open balance. */
    private function balances(string $operator, ?string $branchId, array $filters): Builder
    {
        $parts = $this->database->table('apollo_finance_supplier_invoices as invoice')
            ->join('apollo_finance_supplier_invoice_postings as posting', static function ($join): void {
                $join->on('posting.operator_id', '=', 'invoice.operator_id')->on('posting.invoice_id', '=', 'invoice.id');
            })
            ->join('apollo_finance_entries as entry', static function ($join): void {
                $join->on('entry.operator_id', '=', 'posting.operator_id')->on('entry.id', '=', 'posting.entry_id');
            })
            ->leftJoin('apollo_finance_supplier_invoice_voids as void', static function ($join): void {
                $join->on('void.operator_id', '=', 'invoice.operator_id')->on('void.invoice_id', '=', 'invoice.id');
            })
            ->where('invoice.operator_id', $operator)
            ->whereNull('void.entry_id')
            ->when($branchId !== null, static fn (Builder $query): Builder => $query->where('invoice.branch_id', $branchId))
            ->select(['invoice.id', 'invoice.supplier_id', 'invoice.supplier_name', 'invoice.number', 'entry.number as entry_number',
                'invoice.invoice_date', 'invoice.branch_id', 'invoice.currency', 'invoice.total_amount', 'invoice.registered_by_user_id', 'invoice.registered_at'])
            ->selectRaw(<<<'SQL'
                (SELECT coalesce(sum(a.amount), 0)::numeric(20,2) FROM apollo_finance_supplier_active a
                    WHERE a.operator_id = invoice.operator_id AND a.invoice_id = invoice.id) AS paid,
                (SELECT coalesce(sum(a.amount), 0)::numeric(20,2) FROM apollo_finance_supplier_allocations a
                    JOIN apollo_finance_supplier_payments p ON p.operator_id = a.operator_id AND p.id = a.payment_id
                    JOIN apollo_finance_approvals q ON q.operator_id = p.operator_id AND q.id = p.approval_id
                    WHERE a.operator_id = invoice.operator_id AND a.invoice_id = invoice.id AND q.status = 'pending') AS pending
                SQL);
        foreach (['supplier_id', 'currency'] as $field) {
            if (isset($filters[$field])) {
                $parts->where('invoice.'.$field, $filters[$field]);
            }
        }

        return $this->database->table($this->database->table($parts, 'part')->select('*')->selectRaw('total_amount - paid AS balance'), 'payable');
    }

    /** What changes the debt to one supplier in one currency. Applying a payment does not. @return array{string, list<string>} */
    private function documents(string $operator, ?string $branchId, array $filters): array
    {
        $invoiceBranch = $branchId === null ? '' : ' AND d.branch_id = ?';
        $paymentBranch = $branchId === null ? '' : ' AND d.branch_id = ? AND d.cross_branch = false AND apollo_finance_local_payment(d.operator_id, d.id, d.branch_id)';
        $own = [$operator, $filters['supplier_id'], $filters['currency'], ...($branchId === null ? [] : [$branchId])];
        $where = static fn (string $branch): string => "WHERE d.operator_id = ? AND d.supplier_id = ? AND d.currency = ?{$branch}";
        $entry = static fn (string $record): string => "JOIN apollo_finance_entries e ON e.operator_id = {$record}.operator_id AND e.id = {$record}.entry_id";

        return [<<<SQL
            SELECT 'invoice' AS type, d.id, e.number, d.number AS document, e.move_id, d.invoice_date AS movement_date, d.total_amount AS amount
                FROM apollo_finance_supplier_invoices d JOIN apollo_finance_supplier_invoice_postings p ON p.operator_id = d.operator_id AND p.invoice_id = d.id {$entry('p')} {$where($invoiceBranch)}
            UNION ALL SELECT 'invoice_void', d.id, e.number, d.number AS document, e.move_id, v.void_date, -d.total_amount
                FROM apollo_finance_supplier_invoices d JOIN apollo_finance_supplier_invoice_voids v ON v.operator_id = d.operator_id AND v.invoice_id = d.id {$entry('v')} {$where($invoiceBranch)}
            UNION ALL SELECT 'payment', d.id, e.number, d.reference AS document, e.move_id, d.payment_date, -d.amount
                FROM apollo_finance_supplier_payments d JOIN apollo_finance_supplier_payment_postings p ON p.operator_id = d.operator_id AND p.payment_id = d.id {$entry('p')} {$where($paymentBranch)}
            UNION ALL SELECT 'payment_reversal', d.id, e.number, d.reference AS document, e.move_id, e.entry_date, d.amount
                FROM apollo_finance_supplier_payments d JOIN apollo_finance_supplier_payment_reversals r ON r.operator_id = d.operator_id AND r.payment_id = d.id {$entry('r')} {$where($paymentBranch)}
            SQL, [...$own, ...$own, ...$own, ...$own]];
    }
}
