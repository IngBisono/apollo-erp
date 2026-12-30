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
}
