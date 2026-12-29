<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\OperationLog;
use Apollo\Finance\Application\ReceiptStore;
use Apollo\Finance\Domain\ReceiptDraft;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\UniqueConstraintViolationException;
use stdClass;

final readonly class PostgresReceiptStore implements ReceiptStore
{
    /** What is owed to the customer: nothing once it is reversed. */
    public const UNAPPLIED = <<<'SQL'
        CASE WHEN EXISTS (SELECT 1 FROM apollo_finance_receipt_reversals v WHERE v.operator_id = receipt.operator_id AND v.receipt_id = receipt.id) THEN 0.00
            ELSE receipt.amount - (SELECT coalesce(sum(a.amount), 0) FROM apollo_finance_receipt_applications a WHERE a.operator_id = receipt.operator_id AND a.receipt_id = receipt.id)
                + (SELECT coalesce(sum(r.amount), 0) FROM apollo_finance_receipt_releases r WHERE r.operator_id = receipt.operator_id AND r.receipt_id = receipt.id) END
        SQL;

    public function __construct(private ConnectionInterface $database) {}

    public function save(string $operator, array $receipt): void
    {
        $this->database->table('apollo_finance_receipts')->insert(['operator_id' => $operator, ...$receipt]);
    }

    public function find(string $operator, ?string $branchId, string $id): ?array
    {
        $row = $this->receipts($operator, $branchId)->where('receipt.id', $id)->first();

        return $row === null ? null : $this->snapshot($row);
    }

    public function list(string $operator, ?string $branchId, array $filters, int $page): array
    {
        $query = $this->receipts($operator, $branchId);
        foreach (['from' => '>=', 'to' => '<='] as $bound => $comparison) {
            if (isset($filters[$bound])) {
                $query->where('receipt.receipt_date', $comparison, $filters[$bound]);
            }
        }
        foreach (['agency_id', 'reservation_id', 'branch_id', 'method', 'currency'] as $field) {
            if (isset($filters[$field])) {
                $query->where('receipt.'.$field, $filters[$field]);
            }
        }
        if (isset($filters['status'])) {
            $filters['status'] === 'reversed' ? $query->whereNotNull('reversal.receipt_id') : $query->whereNull('reversal.receipt_id');
        }
        if (isset($filters['unapplied'])) {
            $query->whereRaw('('.self::UNAPPLIED.') '.($filters['unapplied'] === 'true' ? '>' : '=').' 0');
        }
        $rows = $query->orderByDesc('receipt.receipt_date')->orderByDesc('receipt.registered_at')->orderBy('receipt.id')
            ->offset(($page - 1) * OperationLog::PAGE_SIZE)->limit(OperationLog::PAGE_SIZE + 1)->get();

        return PostgresOperationLog::page($rows->map($this->snapshot(...))->all(), $page);
    }

    public function branches(string $operator, ?string $branchId): array
    {
        $boxes = ReceiptDraft::boxes();

        return $this->database->table('apollo_finance_journals')->where('operator_id', $operator)->where('branch_id', $branchId === null ? '<>' : '=', $branchId ?? '')
            ->whereIn('role', $boxes)->groupBy('branch_id')->havingRaw('count(*) = ?', [count($boxes)])->orderBy('branch_id')->pluck('branch_id')->all();
    }

    public function hold(string $operator, string $id): void
    {
        $this->database->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['apollo.finance.receipt.'.$operator.'.'.$id]);
    }

    public function reverse(string $operator, string $id, array $reversal): void
    {
        try {
            $this->database->table('apollo_finance_receipt_reversals')->insert(['operator_id' => $operator, 'receipt_id' => $id, ...$reversal]);
        } catch (UniqueConstraintViolationException) {
            throw new FinanceConflict('The receipt is already reversed.');
        }
    }

    /** A member limited to one branch sees the money of its own boxes and banks. */
    private function receipts(string $operator, ?string $branchId): Builder
    {
        return $this->database->table('apollo_finance_receipts as receipt')
            ->join('apollo_finance_entries as entry', static function ($join): void {
                $join->on('entry.operator_id', '=', 'receipt.operator_id')->on('entry.id', '=', 'receipt.entry_id');
            })
            ->leftJoin('apollo_finance_approvals as approval', static function ($join): void {
                $join->on('approval.operator_id', '=', 'receipt.operator_id')->on('approval.subject_id', '=', 'receipt.id')
                    ->where('approval.kind', '=', 'receipt_reversal')->where('approval.status', '<>', 'rejected');
            })
            ->leftJoin('apollo_finance_receipt_reversals as reversal', static function ($join): void {
                $join->on('reversal.operator_id', '=', 'receipt.operator_id')->on('reversal.receipt_id', '=', 'receipt.id');
            })
            ->leftJoin('apollo_finance_entries as reversal_entry', static function ($join): void {
                $join->on('reversal_entry.operator_id', '=', 'reversal.operator_id')->on('reversal_entry.id', '=', 'reversal.entry_id');
            })
            ->where('receipt.operator_id', $operator)
            ->when($branchId !== null, static fn (Builder $query): Builder => $query->where('receipt.branch_id', $branchId))
            ->select(['receipt.*', 'entry.number', 'entry.rate', 'approval.id as approval_id', 'approval.revision as approval_revision', 'approval.reason',
                'approval.requested_by_user_id', 'approval.requested_at', 'approval.decided_by_user_id', 'approval.decided_at',
                'reversal.receipt_id as reversed', 'reversal.entry_id as reversal_entry_id', 'reversal.reversal_date', 'reversal_entry.number as reversal_number'])
            ->selectRaw('('.self::UNAPPLIED.')::text AS unapplied_amount');
    }

    private function snapshot(stdClass $row): array
    {
        $reversed = $row->reversed !== null;

        return [
            'id'                    => $row->id, 'number' => $row->number, 'status' => $reversed ? 'reversed' : 'registered', 'revision' => $reversed ? 2 : 1,
            'entry_id'              => $row->entry_id, 'branch_id' => $row->branch_id,
            'customer'              => ['type' => $row->agency_id === null ? 'holder' : 'agency', 'agency_id' => $row->agency_id, 'reservation_id' => $row->reservation_id, 'name' => $row->customer_name],
            'method'                => $row->method, 'currency' => $row->currency, 'rate' => $row->rate, 'amount' => $row->amount, 'unapplied_amount' => $row->unapplied_amount, 'receipt_date' => $row->receipt_date, 'reference' => $row->reference,
            'registered_by_user_id' => (int) $row->registered_by_user_id, 'registered_at' => self::utc($row->registered_at),
            'reversal'              => $row->approval_id === null ? null : [
                'status'               => $reversed ? 'issued' : 'pending', 'number' => $row->reversal_number, 'entry_id' => $row->reversal_entry_id, 'reversal_date' => $row->reversal_date,
                'reason'               => $row->reason, 'approval_id' => $row->approval_id, 'approval_revision' => (int) $row->approval_revision,
                'requested_by_user_id' => (int) $row->requested_by_user_id, 'requested_at' => self::utc($row->requested_at),
                'decided_by_user_id'   => $row->decided_by_user_id === null ? null : (int) $row->decided_by_user_id,
                'decided_at'           => $row->decided_at === null ? null : self::utc($row->decided_at),
            ],
        ];
    }

    private static function utc(string $instant): string
    {
        return (new DateTimeImmutable($instant))->setTimezone(new DateTimeZone('UTC'))->format('c');
    }
}
