<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\InvoiceStore;
use Apollo\Finance\Application\OperationLog;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\UniqueConstraintViolationException;
use stdClass;

final readonly class PostgresInvoiceStore implements InvoiceStore
{
    private const LINE = ['service_id', 'type', 'reservation_id', 'reservation_code', 'branch_id', 'agency_reference', 'holder_name', 'service_date',
        'description', 'charge_unit', 'quantity', 'base_amount', 'tax_treatment', 'tax_amount', 'total_amount'];

    public function __construct(private ConnectionInterface $database) {}

    public function invoiced(string $operator, array $serviceIds): array
    {
        return self::creditable($this->database, $operator)->whereNull('credit.note_id')
            ->whereRaw('line.service_id = ANY(?::uuid[])', [self::literal($serviceIds)])->pluck('line.service_id')->all();
    }

    public function save(string $operator, array $invoice, array $lines): void
    {
        $this->database->table('apollo_finance_invoices')->insert(['operator_id' => $operator, ...$invoice]);
        $rows = array_map(static fn (array $line, int $index): array => ['operator_id' => $operator, 'invoice_id' => $invoice['id'], 'position' => $index + 1, ...$line],
            $lines, array_keys($lines));
        try {
            // One statement: the database verifies the invoice against all its lines at once.
            $this->database->table('apollo_finance_invoice_lines')->insert($rows);
        } catch (UniqueConstraintViolationException) {
            throw new FinanceConflict('A service is already invoiced.');
        }
    }

    public function find(string $operator, ?string $branchId, string $id): ?array
    {
        $row = $this->invoices($operator, $branchId)->where('invoice.id', $id)->first();

        return $row === null ? null : $this->snapshot($row);
    }

    public function lines(string $operator, string $id): array
    {
        return self::creditable($this->database, $operator)->where('line.invoice_id', $id)->orderBy('line.position')
            ->get()->map(static fn (stdClass $row): array => (array) $row)->all();
    }

    public function credited(string $operator, array $ids): array
    {
        return $this->database->table('apollo_finance_credit_note_lines')->where('operator_id', $operator)->whereIn('invoice_id', $ids)->groupBy('invoice_id')
            ->selectRaw('invoice_id, sum(total_amount)::text AS credited')->pluck('credited', 'invoice_id')->all();
    }

    /** Lines next to the credit note that took each one back. */
    public static function creditable(ConnectionInterface $database, string $operator): Builder
    {
        return $database->table('apollo_finance_invoice_lines as line')
            ->leftJoin('apollo_finance_credit_note_lines as credit', function ($join): void {
                $join->on('credit.operator_id', '=', 'line.operator_id')->on('credit.invoice_id', '=', 'line.invoice_id')->on('credit.position', '=', 'line.position');
            })
            ->where('line.operator_id', $operator)
            ->select([...array_map(static fn (string $field): string => 'line.'.$field, self::LINE), 'line.position', 'credit.note_id as credit_note_id']);
    }

    public function list(string $operator, ?string $branchId, array $filters, int $page): array
    {
        $query = $this->invoices($operator, $branchId);
        foreach (['from' => '>=', 'to' => '<='] as $bound => $comparison) {
            if (isset($filters[$bound])) {
                $query->where('invoice.invoice_date', $comparison, $filters[$bound]);
            }
        }
        foreach (['agency_id', 'currency'] as $field) {
            if (isset($filters[$field])) {
                $query->where('invoice.'.$field, $filters[$field]);
            }
        }
        $rows = $query->orderByDesc('invoice.invoice_date')->orderByDesc('invoice.issued_at')->orderBy('invoice.id')
            ->offset(($page - 1) * OperationLog::PAGE_SIZE)->limit(OperationLog::PAGE_SIZE + 1)->get();

        return PostgresOperationLog::page($rows->map($this->snapshot(...))->all(), $page);
    }

    public function invoicedRevisions(string $operator, ?string $branchId): array
    {
        return $this->invoicedLines($operator, $branchId)->groupBy('line.reservation_id')->selectRaw('line.reservation_id, min(line.reservation_revision) AS revision')
            ->pluck('revision', 'reservation_id')->map(static fn ($revision): int => (int) $revision)->all();
    }

    public function linesOfReservations(string $operator, ?string $branchId, array $reservationIds): array
    {
        return $this->invoicedLines($operator, $branchId)->whereRaw('line.reservation_id = ANY(?::uuid[])', [self::literal($reservationIds)])
            ->join('apollo_finance_entries as entry', function ($join): void {
                $join->on('entry.operator_id', '=', 'invoice.operator_id')->on('entry.id', '=', 'invoice.entry_id');
            })
            ->orderByDesc('invoice.invoice_date')->orderByDesc('invoice.issued_at')->orderBy('invoice.id')->orderBy('line.position')
            ->select([...array_map(static fn (string $field): string => 'line.'.$field, self::LINE), 'invoice.id as invoice_id', 'entry.number as invoice_number',
                'invoice.agency_id', 'invoice.customer_name', 'invoice.currency'])
            ->get()->map(static fn (stdClass $row): array => (array) $row)->all();
    }

    private function invoicedLines(string $operator, ?string $branchId): Builder
    {
        return self::creditable($this->database, $operator)->whereNull('credit.note_id')->select([])
            ->join('apollo_finance_invoices as invoice', function ($join): void {
                $join->on('invoice.operator_id', '=', 'line.operator_id')->on('invoice.id', '=', 'line.invoice_id');
            })
            ->when($branchId !== null, static fn (Builder $query): Builder => $query->where('invoice.branch_id', $branchId));
    }

    /** A member limited to one branch never sees an invoice with services of several. */
    private function invoices(string $operator, ?string $branchId): Builder
    {
        return $this->database->table('apollo_finance_invoices as invoice')
            ->join('apollo_finance_entries as entry', function ($join): void {
                $join->on('entry.operator_id', '=', 'invoice.operator_id')->on('entry.id', '=', 'invoice.entry_id');
            })
            ->where('invoice.operator_id', $operator)
            ->when($branchId !== null, static fn (Builder $query): Builder => $query->where('invoice.branch_id', $branchId))
            ->select(['invoice.*', 'entry.number', 'entry.rate']);
    }

    private function snapshot(stdClass $row): array
    {
        return [
            'id'                => $row->id, 'number' => $row->number, 'status' => $row->status, 'entry_id' => $row->entry_id, 'branch_id' => $row->branch_id,
            'customer'          => ['type' => $row->customer_type, 'agency_id' => $row->agency_id, 'reservation_id' => $row->reservation_id, 'name' => $row->customer_name],
            'currency'          => $row->currency, 'rate' => $row->rate, 'invoice_date' => $row->invoice_date, 'due_date' => $row->due_date, 'fortnight_start' => $row->fortnight_start,
            'base_amount'       => $row->base_amount, 'tax_amount' => $row->tax_amount, 'total_amount' => $row->total_amount, 'notice' => $row->notice,
            'issued_by_user_id' => (int) $row->issued_by_user_id,
            'issued_at'         => (new DateTimeImmutable($row->issued_at))->setTimezone(new DateTimeZone('UTC'))->format('c'),
        ];
    }

    /** One array binding stays under PostgreSQL's parameter limit whatever the volume. */
    private static function literal(array $ids): string
    {
        return '{'.implode(',', $ids).'}';
    }
}
