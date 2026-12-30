<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\OperationLog;
use Apollo\Finance\Application\SupplierInvoiceApproval;
use Apollo\Finance\Application\SupplierInvoiceStore;
use Apollo\Finance\Application\SupplierInvoiceVoid;
use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\ServicePeriod;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\UniqueConstraintViolationException;
use stdClass;

final readonly class PostgresSupplierInvoiceStore implements SupplierInvoiceStore
{
    private const EXCEPTION_LINE = ['service_id', 'type', 'reservation_id', 'reservation_code', 'service_date', 'description', 'no_show', 'cost_revision', 'committed_amount'];

    /** A rejected approval ends the invoice; any other one is only a stage before its posting. */
    private const STATUS = <<<'SQL'
        CASE WHEN void.entry_id IS NOT NULL THEN 'voided' WHEN posting.entry_id IS NOT NULL THEN 'registered'
            WHEN apollo_finance_supplier_invoice_stands(invoice.operator_id, invoice.id) THEN 'pending' ELSE 'rejected' END
        SQL;

    public function __construct(private ConnectionInterface $database) {}

    public function invoiced(string $operator, array $serviceIds): array
    {
        if ($serviceIds === []) {
            return [];
        }

        $ids = [];
        foreach ($this->standing($operator)->whereRaw('line.service_id = ANY(?::uuid[])', ['{'.implode(',', $serviceIds).'}'])->select('line.service_id')->cursor() as $row) {
            $ids[] = (string) $row->service_id;
        }

        return $ids;
    }

    public function save(string $operator, array $invoice, array $lines): void
    {
        try {
            $this->database->table('apollo_finance_supplier_invoices')->insert(['operator_id' => $operator, ...$invoice]);
        } catch (UniqueConstraintViolationException) {
            throw new FinanceConflict('The supplier already has that number.', FinanceConflict::INVOICE_NUMBER_REPEATED);
        }
        $rows = array_map(static fn (array $line, int $index): array => ['operator_id' => $operator, 'invoice_id' => $invoice['id'], 'position' => $index + 1, ...$line],
            $lines, array_keys($lines));
        try {
            // One statement: the database verifies the invoice against all its lines at once.
            $this->database->table('apollo_finance_supplier_invoice_lines')->insert($rows);
        } catch (UniqueConstraintViolationException) {
            throw new FinanceConflict('A service is in another supplier invoice.', FinanceConflict::SERVICE_INVOICED);
        }
    }

    public function post(string $operator, string $id, array $posting): void
    {
        $this->database->table('apollo_finance_supplier_invoice_postings')->insert(['operator_id' => $operator, 'invoice_id' => $id, ...$posting]);
    }

    public function void(string $operator, string $id, array $void): void
    {
        try {
            $this->database->table('apollo_finance_supplier_invoice_voids')->insert(['operator_id' => $operator, 'invoice_id' => $id, ...$void]);
        } catch (UniqueConstraintViolationException) {
            throw new FinanceConflict('The supplier invoice is already voided.');
        }
    }

    public function find(string $operator, ?string $branchId, string $id): ?array
    {
        $row = $this->invoices($operator, $branchId)->where('invoice.id', $id)->first();

        return $row === null ? null : $this->snapshot($row);
    }

    public function list(string $operator, ?string $branchId, array $filters, int $page): array
    {
        $query = $this->invoices($operator, $branchId);
        foreach (['from' => '>=', 'to' => '<='] as $bound => $comparison) {
            if (isset($filters[$bound])) {
                $query->where('invoice.invoice_date', $comparison, $filters[$bound]);
            }
        }
        foreach (['supplier_id', 'currency'] as $field) {
            if (isset($filters[$field])) {
                $query->where('invoice.'.$field, $filters[$field]);
            }
        }
        if (isset($filters['status'])) {
            $query->whereRaw('('.self::STATUS.') = ?', [$filters['status']]);
        }
        $rows = $query->orderByDesc('invoice.invoice_date')->orderByDesc('invoice.registered_at')->orderBy('invoice.id')
            ->offset(($page - 1) * OperationLog::PAGE_SIZE)->limit(OperationLog::PAGE_SIZE + 1)->get();

        return PostgresOperationLog::page($rows->map($this->snapshot(...))->all(), $page);
    }

    public function lines(string $operator, string $id): array
    {
        return $this->database->table('apollo_finance_supplier_invoice_lines')->where('operator_id', $operator)->where('invoice_id', $id)->orderBy('position')
            ->get([...self::EXCEPTION_LINE, 'branch_id', 'base_amount', 'tax_treatment', 'tax_amount', 'total_amount'])
            ->map(static fn (stdClass $row): array => (array) $row)->all();
    }

    public function linesBetween(string $operator, ?string $branchId, ServicePeriod $period, ?string $supplierId): array
    {
        $rows = [];
        foreach ($this->standing($operator)->whereBetween('line.service_date', [$period->from->value, $period->to->value])
            ->when($branchId !== null, static fn (Builder $query): Builder => $query->where('invoice.branch_id', $branchId))
            ->when($supplierId !== null, static fn (Builder $query): Builder => $query->where('invoice.supplier_id', $supplierId))
            ->orderBy('line.service_date')->orderBy('line.service_id')
            ->select([...array_map(static fn (string $field): string => 'line.'.$field, self::EXCEPTION_LINE), 'invoice.id as invoice_id', 'invoice.number', 'invoice.supplier_id', 'invoice.supplier_name', 'invoice.currency'])
            ->cursor() as $row) {
            $rows[] = (array) $row;
        }

        return $rows;
    }

    /** Lines that keep their service: the ones of an invoice that was neither rejected nor voided. */
    private function standing(string $operator): Builder
    {
        return $this->database->table('apollo_finance_supplier_invoice_lines as line')
            ->join('apollo_finance_supplier_invoices as invoice', static function ($join): void {
                $join->on('invoice.operator_id', '=', 'line.operator_id')->on('invoice.id', '=', 'line.invoice_id');
            })
            ->where('line.operator_id', $operator)->whereRaw('apollo_finance_supplier_invoice_stands(invoice.operator_id, invoice.id)');
    }

    private function invoices(string $operator, ?string $branchId): Builder
    {
        $of = static fn (string $table, string $own, string $other): callable => static function ($join) use ($table, $own, $other): void {
            $join->on($table.'.operator_id', '=', 'invoice.operator_id')->on($table.'.'.$own, '=', $other);
        };

        return $this->database->table('apollo_finance_supplier_invoices as invoice')
            ->leftJoin('apollo_finance_supplier_invoice_postings as posting', $of('posting', 'invoice_id', 'invoice.id'))
            ->leftJoin('apollo_finance_entries as entry', $of('entry', 'id', 'posting.entry_id'))
            ->leftJoin('apollo_finance_supplier_invoice_voids as void', $of('void', 'invoice_id', 'invoice.id'))
            ->leftJoin('apollo_finance_entries as void_entry', $of('void_entry', 'id', 'void.entry_id'))
            ->where('invoice.operator_id', $operator)
            ->when($branchId !== null, static fn (Builder $query): Builder => $query->where('invoice.branch_id', $branchId))
            ->select(['invoice.*', 'posting.entry_id', 'entry.number as entry_number', 'entry.rate', 'void.entry_id as void_entry_id', 'void.void_date', 'void_entry.number as void_number'])
            ->selectRaw(self::STATUS.' AS status')
            ->selectRaw(SecondPersonRequest::select(SupplierInvoiceApproval::KIND, 'invoice'))->selectRaw(SecondPersonRequest::select(SupplierInvoiceVoid::KIND, 'invoice'));
    }

    private function snapshot(stdClass $row): array
    {
        $approval = SecondPersonRequest::read($row->supplier_invoice, $row->entry_id, $row->entry_number, $row->entry_id === null ? null : $row->invoice_date);

        return [
            'id'                    => $row->id, 'status' => $row->status, 'revision' => 1 + (int) ($approval !== null && $row->entry_id !== null) + (int) ($row->void_entry_id !== null),
            'supplier'              => ['id' => $row->supplier_id, 'name' => $row->supplier_name], 'number' => $row->number, 'invoice_date' => $row->invoice_date, 'branch_id' => $row->branch_id,
            'currency'              => $row->currency, 'rate' => $row->rate, 'service_count' => (int) $row->service_count, 'committed_amount' => $row->committed_amount,
            'base_amount'           => $row->base_amount, 'tax_amount' => $row->tax_amount, 'total_amount' => $row->total_amount,
            'difference_amount'     => Cents::format(Cents::signed($row->base_amount) - Cents::signed($row->committed_amount)),
            'needs_approval'        => $row->needs_approval, 'approval_id' => $approval['approval_id'] ?? null, 'entry_id' => $row->entry_id, 'entry_number' => $row->entry_number,
            'registered_by_user_id' => (int) $row->registered_by_user_id, 'registered_at' => SecondPersonRequest::utc($row->registered_at),
            'approval'              => $approval, 'void' => SecondPersonRequest::read($row->supplier_invoice_void, $row->void_entry_id, $row->void_number, $row->void_date),
        ];
    }
}
