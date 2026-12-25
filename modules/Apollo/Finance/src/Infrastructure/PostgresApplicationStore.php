<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Application\ApplicationStore;
use Apollo\Finance\Application\OperationLog;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use stdClass;

final readonly class PostgresApplicationStore implements ApplicationStore
{
    private const APPLIED = 'application.amount - coalesce(taken.amount, 0)';

    public function __construct(private ConnectionInterface $database) {}

    public function apply(string $operator, array $application): void
    {
        $this->database->table('apollo_finance_receipt_applications')->insert(['operator_id' => $operator, ...$application]);
    }

    public function release(string $operator, array $release): void
    {
        $this->database->table('apollo_finance_receipt_releases')->insert(['operator_id' => $operator, ...$release]);
    }

    public function find(string $operator, ?string $branchId, string $id): ?array
    {
        $row = $this->applications($operator)->where('application.id', $id)
            ->when($branchId !== null, static fn (Builder $query): Builder => $query->where('receipt.branch_id', $branchId)->where('invoice.branch_id', $branchId))->first();

        return $row === null ? null : $this->snapshot($row);
    }

    public function applied(string $operator, ?string $receiptId, ?string $invoiceId): array
    {
        return $this->filtered($operator, array_filter(['receipt_id' => $receiptId, 'invoice_id' => $invoiceId]))->whereRaw(self::APPLIED.' > 0')
            ->orderByDesc('entry.move_id')->get()->map($this->snapshot(...))->all();
    }

    public function list(string $operator, ?string $branchId, array $filters, int $page): array
    {
        $rows = $this->filtered($operator, $filters)
            ->when($branchId !== null, static fn (Builder $query): Builder => $query->where(static fn (Builder $side): Builder => $side->where('receipt.branch_id', $branchId)->orWhere('invoice.branch_id', $branchId)))
            ->orderByDesc('entry.move_id')->offset(($page - 1) * OperationLog::PAGE_SIZE)->limit(OperationLog::PAGE_SIZE + 1)->get();

        return PostgresOperationLog::page($rows->map(function (stdClass $row) use ($branchId): array {
            $hidden = [...($branchId === null || $row->receipt_branch === $branchId ? [] : ['receipt_id' => null, 'receipt_number' => null]),
                ...($branchId === null || $row->invoice_branch === $branchId ? [] : ['invoice_id' => null, 'invoice_number' => null])];

            return [...$this->snapshot($row), ...$hidden];
        })->all(), $page);
    }

    /** @param array{receipt_id?: string, invoice_id?: string} $filters */
    private function filtered(string $operator, array $filters): Builder
    {
        $query = $this->applications($operator);
        foreach ($filters as $field => $id) {
            $query->where('application.'.$field, $id);
        }

        return $query;
    }

    private function applications(string $operator): Builder
    {
        $same = static fn (string $table, string $own, string $other): callable => static function ($join) use ($table, $own, $other): void {
            $join->on($table.'.operator_id', '=', 'application.operator_id')->on($table.'.'.$own, '=', $other);
        };

        return $this->database->table('apollo_finance_receipt_applications as application')
            ->join('apollo_finance_entries as entry', $same('entry', 'id', 'application.entry_id'))
            ->join('apollo_finance_receipts as receipt', $same('receipt', 'id', 'application.receipt_id'))
            ->join('apollo_finance_entries as receipt_entry', $same('receipt_entry', 'id', 'receipt.entry_id'))
            ->join('apollo_finance_invoices as invoice', $same('invoice', 'id', 'application.invoice_id'))
            ->join('apollo_finance_entries as invoice_entry', $same('invoice_entry', 'id', 'invoice.entry_id'))
            ->leftJoin('apollo_finance_approvals as approval', static function ($join): void {
                $join->on('approval.operator_id', '=', 'application.operator_id')->on('approval.subject_id', '=', 'application.id')
                    ->where('approval.kind', '=', 'application_release')->where('approval.status', '=', 'pending');
            })
            ->leftJoinLateral(<<<'SQL'
                SELECT sum(r.amount) AS amount, count(*) AS parts, json_agg(json_build_object('id', r.id, 'cause', p.kind, 'approval_id', r.approval_id, 'entry_id', r.entry_id,
                        'number', e.number, 'amount', r.amount::text, 'release_date', r.release_date) ORDER BY e.move_id) AS releases
                    FROM apollo_finance_receipt_releases r
                    JOIN apollo_finance_approvals p ON p.operator_id = r.operator_id AND p.id = r.approval_id
                    JOIN apollo_finance_entries e ON e.operator_id = r.operator_id AND e.id = r.entry_id
                    WHERE r.operator_id = application.operator_id AND r.application_id = application.id
                SQL, 'taken')
            ->where('application.operator_id', $operator)
            ->select(['application.*', 'entry.number', 'receipt.branch_id as receipt_branch', 'receipt_entry.number as receipt_number', 'invoice.branch_id as invoice_branch',
                'invoice_entry.number as invoice_number', 'invoice.customer_name', 'invoice.currency', 'approval.id as pending_approval_id', 'taken.parts', 'taken.releases'])
            ->selectRaw('('.self::APPLIED.')::text AS applied_amount');
    }

    private function snapshot(stdClass $row): array
    {
        return [
            'id'                          => $row->id, 'status' => $row->applied_amount === '0.00' ? 'released' : 'applied', 'revision' => 1 + (int) $row->parts,
            'receipt_id'                  => $row->receipt_id, 'receipt_number' => $row->receipt_number, 'invoice_id' => $row->invoice_id, 'invoice_number' => $row->invoice_number,
            'customer_name'               => $row->customer_name, 'currency' => $row->currency, 'amount' => $row->amount, 'applied_amount' => $row->applied_amount,
            'entry_id'                    => $row->entry_id, 'number' => $row->number, 'application_date' => $row->application_date, 'applied_by_user_id' => (int) $row->applied_by_user_id,
            'applied_at'                  => (new DateTimeImmutable($row->applied_at))->setTimezone(new DateTimeZone('UTC'))->format('c'),
            'pending_release_approval_id' => $row->pending_approval_id, 'releases' => json_decode($row->releases ?? '[]', true, flags: JSON_THROW_ON_ERROR),
        ];
    }
}
