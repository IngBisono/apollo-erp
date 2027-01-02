<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Application\ApprovalStore;
use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\OperationLog;
use Apollo\Identity\Contracts\AuthorizedActor;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use stdClass;

final readonly class PostgresApprovalStore implements ApprovalStore
{
    public function __construct(private ConnectionInterface $database) {}

    public function find(string $operator, string $id): ?array
    {
        $row = $this->approvals($operator)->where('id', $id)->first();

        return $row === null ? null : $this->snapshot($row);
    }

    public function list(string $operator, ?string $branchId, array $filters, int $page): array
    {
        $rows = $this->approvals($operator)->where(array_intersect_key($filters, ['status' => true]))
            ->when($branchId !== null, static fn (Builder $query): Builder => $query->whereRaw(<<<'SQL'
                CASE kind
                    WHEN 'credit_note' THEN EXISTS (SELECT 1 FROM apollo_finance_credit_requests r
                        JOIN apollo_finance_invoices i ON i.operator_id = r.operator_id AND i.id = r.invoice_id
                        WHERE r.operator_id = apollo_finance_approvals.operator_id AND r.id = apollo_finance_approvals.subject_id AND i.branch_id = ?)
                    WHEN 'receipt_reversal' THEN EXISTS (SELECT 1 FROM apollo_finance_receipts r
                        WHERE r.operator_id = apollo_finance_approvals.operator_id AND r.id = apollo_finance_approvals.subject_id AND r.branch_id = ?)
                    WHEN 'application_release' THEN EXISTS (SELECT 1 FROM apollo_finance_receipt_applications a
                        JOIN apollo_finance_receipts r ON r.operator_id = a.operator_id AND r.id = a.receipt_id
                        JOIN apollo_finance_invoices i ON i.operator_id = a.operator_id AND i.id = a.invoice_id
                        WHERE a.operator_id = apollo_finance_approvals.operator_id AND a.id = apollo_finance_approvals.subject_id AND r.branch_id = ? AND i.branch_id = ?)
                    WHEN 'deposit_reversal' THEN EXISTS (SELECT 1 FROM apollo_finance_deposits d
                        WHERE d.operator_id = apollo_finance_approvals.operator_id AND d.id = apollo_finance_approvals.subject_id AND d.branch_id = ?)
                    WHEN 'cash_difference' THEN EXISTS (SELECT 1 FROM apollo_finance_cash_closings c
                        WHERE c.operator_id = apollo_finance_approvals.operator_id AND c.id = apollo_finance_approvals.subject_id AND c.branch_id = ?)
                    WHEN 'cash_reopening' THEN EXISTS (SELECT 1 FROM apollo_finance_cash_closings c
                        WHERE c.operator_id = apollo_finance_approvals.operator_id AND c.id = apollo_finance_approvals.subject_id AND c.branch_id = ?)
                    WHEN 'bank_reopening' THEN EXISTS (SELECT 1 FROM apollo_finance_bank_reconciliations r
                        WHERE r.operator_id = apollo_finance_approvals.operator_id AND r.id = apollo_finance_approvals.subject_id AND r.branch_id = ?)
                    WHEN 'supplier_invoice' THEN EXISTS (SELECT 1 FROM apollo_finance_supplier_invoices i
                        WHERE i.operator_id = apollo_finance_approvals.operator_id AND i.id = apollo_finance_approvals.subject_id AND i.branch_id = ?)
                    WHEN 'supplier_invoice_void' THEN EXISTS (SELECT 1 FROM apollo_finance_supplier_invoices i
                        WHERE i.operator_id = apollo_finance_approvals.operator_id AND i.id = apollo_finance_approvals.subject_id AND i.branch_id = ?)
                    WHEN 'supplier_payment' THEN EXISTS (SELECT 1 FROM apollo_finance_supplier_payments p
                        WHERE p.operator_id = apollo_finance_approvals.operator_id AND p.id = apollo_finance_approvals.subject_id AND p.branch_id = ? AND NOT p.cross_branch AND apollo_finance_local_payment(p.operator_id, p.id, p.branch_id))
                    WHEN 'supplier_payment_reversal' THEN EXISTS (SELECT 1 FROM apollo_finance_supplier_payments p
                        WHERE p.operator_id = apollo_finance_approvals.operator_id AND p.id = apollo_finance_approvals.subject_id AND p.branch_id = ? AND NOT p.cross_branch AND apollo_finance_local_payment(p.operator_id, p.id, p.branch_id))
                    WHEN 'supplier_application_release' THEN EXISTS (SELECT 1 FROM apollo_finance_supplier_applications a
                        JOIN apollo_finance_supplier_payments p ON (p.operator_id, p.id) = (a.operator_id, a.payment_id)
                        JOIN apollo_finance_supplier_invoices i ON (i.operator_id, i.id) = (a.operator_id, a.invoice_id)
                        WHERE a.operator_id = apollo_finance_approvals.operator_id AND a.id = apollo_finance_approvals.subject_id
                            AND p.branch_id = ? AND NOT p.cross_branch AND apollo_finance_local_payment(p.operator_id, p.id, p.branch_id) AND i.branch_id = ?)
                    WHEN 'expense_void' THEN EXISTS (SELECT 1 FROM apollo_finance_expenses x
                        WHERE x.operator_id = apollo_finance_approvals.operator_id AND x.id = apollo_finance_approvals.subject_id AND x.branch_id = ?)
                    -- The month belongs to the whole operator. A kind missing here stays hidden from a branch instead of leaking.
                    WHEN 'period_reopening' THEN true
                    ELSE false END
                SQL, array_fill(0, 15, $branchId)))
            ->orderByDesc('requested_at')->orderBy('id')
            ->offset(($page - 1) * OperationLog::PAGE_SIZE)->limit(OperationLog::PAGE_SIZE + 1)->get();

        return PostgresOperationLog::page($rows->map($this->snapshot(...))->all(), $page);
    }

    public function request(AuthorizedActor $actor, string $id, string $kind, string $subjectId, int $subjectRevision, string $subject, string $reason): array
    {
        if ($this->database->table('apollo_finance_approvals')->insertOrIgnore([
            'operator_id'                => $actor->operatorId, 'id' => $id, 'kind' => $kind, 'subject_id' => $subjectId,
            'subject_revision'           => $subjectRevision, 'subject' => $subject, 'reason' => $reason, 'status' => 'pending',
            'requested_by_user_id'       => $actor->userId, 'requested_by_membership_id' => $actor->membershipId,
            'requested_at'               => gmdate('c'), 'revision' => 1,
        ]) !== 1) {
            throw new FinanceConflict;
        }

        return $this->find($actor->operatorId, $id) ?? throw new FinanceConflict;
    }

    public function decide(AuthorizedActor $actor, string $id, int $expectedRevision, string $status): array
    {
        if ($this->approvals($actor->operatorId)->where('id', $id)->where('revision', $expectedRevision)->where('status', 'pending')->update([
            'status'                   => $status, 'decided_by_user_id' => $actor->userId,
            'decided_by_membership_id' => $actor->membershipId, 'decided_at' => gmdate('c'), 'revision' => $expectedRevision + 1,
        ]) !== 1) {
            throw new FinanceConflict;
        }

        return $this->find($actor->operatorId, $id) ?? throw new FinanceConflict;
    }

    private function snapshot(stdClass $row): array
    {
        return [
            'id'                   => $row->id, 'kind' => $row->kind, 'subject_id' => $row->subject_id,
            'subject_revision'     => (int) $row->subject_revision, 'subject' => $row->subject, 'reason' => $row->reason, 'status' => $row->status,
            'requested_by_user_id' => (int) $row->requested_by_user_id, 'requested_at' => self::utc($row->requested_at),
            'decided_by_user_id'   => $row->decided_by_user_id === null ? null : (int) $row->decided_by_user_id,
            'decided_at'           => $row->decided_at === null ? null : self::utc($row->decided_at), 'revision' => (int) $row->revision,
        ];
    }

    private static function utc(string $instant): string
    {
        return (new DateTimeImmutable($instant))->setTimezone(new DateTimeZone('UTC'))->format('c');
    }

    private function approvals(string $operator): Builder
    {
        return $this->database->table('apollo_finance_approvals')->where('operator_id', $operator);
    }
}
