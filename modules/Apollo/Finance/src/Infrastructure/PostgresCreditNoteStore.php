<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Application\CreditNoteStore;
use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\OperationLog;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\UniqueConstraintViolationException;
use stdClass;

final readonly class PostgresCreditNoteStore implements CreditNoteStore
{
    /** The one of the approval, except that an approved request is already an issued note. */
    private const STATUS = ['pending' => 'pending', 'approved' => 'issued', 'rejected' => 'rejected'];

    public function __construct(private ConnectionInterface $database) {}

    public function request(string $operator, array $request, array $positions): void
    {
        $this->database->table('apollo_finance_credit_requests')->insert(['operator_id' => $operator, ...$request, 'positions' => '{'.implode(',', $positions).'}']);
    }

    public function subject(string $operator, string $id): ?array
    {
        $row = $this->database->selectOne(<<<'SQL'
            SELECT e.number AS invoice_number, r.voids_invoice, i.currency, r.total_amount, i.customer_name FROM apollo_finance_credit_requests r
                JOIN apollo_finance_invoices i ON i.operator_id = r.operator_id AND i.id = r.invoice_id
                JOIN apollo_finance_entries e ON e.operator_id = i.operator_id AND e.id = i.entry_id
                WHERE r.operator_id = ? AND r.id = ?
            SQL, [$operator, $id]);

        return $row === null ? null : (array) $row;
    }

    public function find(string $operator, ?string $branchId, string $id): ?array
    {
        $row = $this->notes($operator, $branchId)->where('request.id', $id)->first();

        return $row === null ? null : $this->snapshot($row);
    }

    public function list(string $operator, ?string $branchId, array $filters, int $page): array
    {
        $query = $this->notes($operator, $branchId);
        if (isset($filters['invoice_id'])) {
            $query->where('request.invoice_id', $filters['invoice_id']);
        }
        if (isset($filters['status'])) {
            $query->where('approval.status', array_search($filters['status'], self::STATUS, true));
        }
        $rows = $query->orderByDesc('approval.requested_at')->orderBy('request.id')
            ->offset(($page - 1) * OperationLog::PAGE_SIZE)->limit(OperationLog::PAGE_SIZE + 1)->get();

        return PostgresOperationLog::page($rows->map($this->snapshot(...))->all(), $page);
    }

    public function lines(string $operator, string $id): array
    {
        return PostgresInvoiceStore::creditable($this->database, $operator)
            ->join('apollo_finance_credit_requests as request', function ($join): void {
                $join->on('request.operator_id', '=', 'line.operator_id')->on('request.invoice_id', '=', 'line.invoice_id')
                    ->whereRaw('line.position = ANY(request.positions)');
            })->where('request.id', $id)->orderBy('line.position')->get()->map(static fn (stdClass $row): array => (array) $row)->all();
    }

    public function issued(string $operator, string $invoiceId): array
    {
        return array_map(static fn (stdClass $row): array => (array) $row, $this->database->select(<<<'SQL'
            SELECT e.number, n.note_date, n.total_amount FROM apollo_finance_credit_notes n
                JOIN apollo_finance_entries e ON e.operator_id = n.operator_id AND e.id = n.entry_id
                WHERE n.operator_id = ? AND n.invoice_id = ? ORDER BY n.issued_at, n.note_date, e.number
            SQL, [$operator, $invoiceId]));
    }

    public function hold(string $operator, string $invoiceId): void
    {
        $this->database->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['apollo.finance.credit.'.$operator.'.'.$invoiceId]);
    }

    public function issue(string $operator, string $id, array $issue): void
    {
        $this->database->insert(<<<'SQL'
            INSERT INTO apollo_finance_credit_notes (operator_id, id, invoice_id, branch_id, customer_type, agency_id, reservation_id, customer_name, currency,
                    base_amount, tax_amount, total_amount, reason, entry_id, note_date, notice, issued_by_user_id, issued_at)
                SELECT r.operator_id, r.id, r.invoice_id, i.branch_id, i.customer_type, i.agency_id, i.reservation_id, i.customer_name, i.currency,
                    r.base_amount, r.tax_amount, r.total_amount, a.reason, ?, ?, ?, ?, ?
                FROM apollo_finance_credit_requests r
                JOIN apollo_finance_invoices i ON i.operator_id = r.operator_id AND i.id = r.invoice_id
                JOIN apollo_finance_approvals a ON a.operator_id = r.operator_id AND a.kind = 'credit_note' AND a.subject_id = r.id
                WHERE r.operator_id = ? AND r.id = ?
            SQL, [$issue['entry_id'], $issue['note_date'], $issue['notice'], $issue['issued_by_user_id'], $issue['issued_at'], $operator, $id]);
        try {
            // One statement: the database verifies the note against what was approved at once.
            $this->database->insert(<<<'SQL'
                INSERT INTO apollo_finance_credit_note_lines (operator_id, note_id, invoice_id, position, service_id, type, reservation_id, reservation_code,
                        branch_id, agency_reference, holder_name, service_date, description, charge_unit, quantity, base_amount, tax_treatment, tax_amount, total_amount)
                    SELECT l.operator_id, r.id, l.invoice_id, l.position, l.service_id, l.type, l.reservation_id, l.reservation_code,
                        l.branch_id, l.agency_reference, l.holder_name, l.service_date, l.description, l.charge_unit, l.quantity, l.base_amount, l.tax_treatment, l.tax_amount, l.total_amount
                    FROM apollo_finance_credit_requests r
                    JOIN apollo_finance_invoice_lines l ON l.operator_id = r.operator_id AND l.invoice_id = r.invoice_id AND l.position = ANY(r.positions)
                    WHERE r.operator_id = ? AND r.id = ? ORDER BY l.position
                SQL, [$operator, $id]);
        } catch (UniqueConstraintViolationException) {
            throw new FinanceConflict('A line is credited only once.');
        }
    }

    /** A member limited to one branch sees the notes of the invoices it sees. */
    private function notes(string $operator, ?string $branchId): Builder
    {
        $same = static fn (string $table, string $own, string $other): callable => static function ($join) use ($table, $own, $other): void {
            $join->on($table.'.operator_id', '=', 'request.operator_id')->on($table.'.'.$own, '=', $other);
        };

        return $this->database->table('apollo_finance_credit_requests as request')
            ->join('apollo_finance_invoices as invoice', $same('invoice', 'id', 'request.invoice_id'))
            ->join('apollo_finance_entries as invoice_entry', $same('invoice_entry', 'id', 'invoice.entry_id'))
            ->join('apollo_finance_approvals as approval', function ($join): void {
                $join->on('approval.operator_id', '=', 'request.operator_id')->on('approval.subject_id', '=', 'request.id')->where('approval.kind', '=', 'credit_note');
            })
            ->leftJoin('apollo_finance_credit_notes as note', $same('note', 'id', 'request.id'))
            ->leftJoin('apollo_finance_entries as note_entry', $same('note_entry', 'id', 'note.entry_id'))
            ->where('request.operator_id', $operator)
            ->when($branchId !== null, static fn (Builder $query): Builder => $query->where('invoice.branch_id', $branchId))
            ->select(['request.*', 'invoice.branch_id', 'invoice.customer_type', 'invoice.agency_id', 'invoice.reservation_id', 'invoice.customer_name', 'invoice.currency',
                'invoice.invoice_date', 'invoice.notice', 'invoice_entry.number as invoice_number', 'invoice_entry.rate', 'note.entry_id', 'note.note_date', 'note_entry.number',
                'approval.id as approval_id', 'approval.revision as approval_revision', 'approval.status', 'approval.reason', 'approval.requested_by_user_id',
                'approval.requested_at', 'approval.decided_by_user_id', 'approval.decided_at']);
    }

    private function snapshot(stdClass $row): array
    {
        return [
            'id'                   => $row->id, 'status' => self::STATUS[$row->status], 'number' => $row->number, 'entry_id' => $row->entry_id, 'note_date' => $row->note_date,
            'invoice_id'           => $row->invoice_id, 'invoice_number' => $row->invoice_number, 'invoice_date' => $row->invoice_date, 'voids_invoice' => $row->voids_invoice,
            'branch_id'            => $row->branch_id,
            'customer'             => ['type' => $row->customer_type, 'agency_id' => $row->agency_id, 'reservation_id' => $row->reservation_id, 'name' => $row->customer_name],
            'currency'             => $row->currency, 'rate' => $row->rate, 'base_amount' => $row->base_amount, 'tax_amount' => $row->tax_amount, 'total_amount' => $row->total_amount,
            'reason'               => $row->reason, 'notice' => $row->notice, 'approval_id' => $row->approval_id, 'approval_revision' => (int) $row->approval_revision,
            'requested_by_user_id' => (int) $row->requested_by_user_id, 'requested_at' => self::utc($row->requested_at),
            'decided_by_user_id'   => $row->decided_by_user_id === null ? null : (int) $row->decided_by_user_id,
            'decided_at'           => $row->decided_at === null ? null : self::utc($row->decided_at),
        ];
    }

    private static function utc(string $instant): string
    {
        return (new DateTimeImmutable($instant))->setTimezone(new DateTimeZone('UTC'))->format('c');
    }
}
