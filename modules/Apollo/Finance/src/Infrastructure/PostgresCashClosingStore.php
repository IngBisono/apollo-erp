<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Application\CashClosingStore;
use Apollo\Finance\Application\CashDifference;
use Apollo\Finance\Application\CashReopening;
use Apollo\Finance\Application\OperationLog;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use stdClass;

final readonly class PostgresCashClosingStore implements CashClosingStore
{
    public function __construct(private ConnectionInterface $database) {}

    public function save(string $operator, array $closing): void
    {
        $this->database->table('apollo_finance_cash_closings')->insert(['operator_id' => $operator, ...$closing]);
    }

    public function find(string $operator, ?string $branchId, string $id): ?array
    {
        $row = $this->closings($operator, $branchId)->where('closing.id', $id)->first();

        return $row === null ? null : $this->snapshot($row);
    }

    public function list(string $operator, ?string $branchId, array $filters, int $page): array
    {
        $query = $this->closings($operator, $branchId);
        foreach (['from' => '>=', 'to' => '<='] as $bound => $comparison) {
            if (isset($filters[$bound])) {
                $query->where('closing.closing_date', $comparison, $filters[$bound]);
            }
        }
        foreach (['branch_id', 'currency'] as $field) {
            if (isset($filters[$field])) {
                $query->where('closing.'.$field, $filters[$field]);
            }
        }
        if (isset($filters['status'])) {
            $query->whereNull('reopening.closing_id', not: $filters['status'] === 'reopened');
        }
        $rows = $query->orderByDesc('closing.closing_date')->orderByDesc('closing.closed_at')->orderBy('closing.id')
            ->offset(($page - 1) * OperationLog::PAGE_SIZE)->limit(OperationLog::PAGE_SIZE + 1)->get();

        return PostgresOperationLog::page($rows->map($this->snapshot(...))->all(), $page);
    }

    public function adjust(string $operator, string $id, array $adjustment): void
    {
        $this->database->table('apollo_finance_cash_adjustments')->insert(['operator_id' => $operator, 'closing_id' => $id, ...$adjustment]);
    }

    public function reopen(string $operator, string $id, array $reopening): void
    {
        $this->database->table('apollo_finance_cash_reopenings')->insert(['operator_id' => $operator, 'closing_id' => $id, ...$reopening]);
    }

    private function closings(string $operator, ?string $branchId): Builder
    {
        return $this->database->table('apollo_finance_cash_closings as closing')
            ->leftJoin('apollo_finance_cash_reopenings as reopening', static function ($join): void {
                $join->on('reopening.operator_id', '=', 'closing.operator_id')->on('reopening.closing_id', '=', 'closing.id');
            })
            ->leftJoin('apollo_finance_entries as entry', static function ($join): void {
                $join->on('entry.operator_id', '=', 'closing.operator_id')->on('entry.cash_closing_id', '=', 'closing.id');
            })
            ->where('closing.operator_id', $operator)
            ->when($branchId !== null, static fn (Builder $query): Builder => $query->where('closing.branch_id', $branchId))
            ->select(['closing.*', 'reopening.closing_id as reopened', 'entry.id as entry_id', 'entry.number', 'entry.entry_date'])
            ->selectRaw(SecondPersonRequest::select(CashDifference::KIND, 'closing'))->selectRaw(SecondPersonRequest::select(CashReopening::KIND, 'closing'));
    }

    private function snapshot(stdClass $row): array
    {
        $adjustment = SecondPersonRequest::read($row->cash_difference, $row->entry_id, $row->number, $row->entry_date);

        return [
            'id'                => $row->id, 'status' => $row->reopened === null ? 'closed' : 'reopened', 'revision' => $row->reopened === null ? 1 : 2,
            'branch_id'         => $row->branch_id, 'currency' => $row->currency, 'closing_date' => $row->closing_date,
            'counted_amount'    => $row->counted_amount, 'expected_amount' => $row->expected_amount, 'difference_amount' => $row->difference_amount,
            'difference_status' => $row->difference_amount === '0.00' ? 'none' : ($adjustment['status'] ?? 'unexplained'),
            'closed_by_user_id' => (int) $row->closed_by_user_id, 'closed_at' => SecondPersonRequest::utc($row->closed_at),
            'adjustment'        => $adjustment, 'reopening' => SecondPersonRequest::read($row->cash_reopening),
        ];
    }
}
