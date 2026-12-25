<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\OperationLog;
use Apollo\Finance\Application\PeriodStore;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use stdClass;

final readonly class PostgresPeriodStore implements PeriodStore
{
    public function __construct(private ConnectionInterface $database) {}

    public function find(string $operator, string $id): ?array
    {
        $row = $this->periods($operator)->where('id', $id)->first();

        return $row === null ? null : $this->snapshot($row);
    }

    public function list(string $operator, array $filters, int $page): array
    {
        $rows = $this->periods($operator)->where(array_intersect_key($filters, ['status' => true]))->orderByDesc('month')
            ->offset(($page - 1) * OperationLog::PAGE_SIZE)->limit(OperationLog::PAGE_SIZE + 1)->get();

        return PostgresOperationLog::page($rows->map($this->snapshot(...))->all(), $page);
    }

    public function open(string $operator, string $id, string $month): array
    {
        if ($this->database->table('apollo_finance_periods')->insertOrIgnore([
            'operator_id' => $operator, 'id' => $id, 'month' => $month, 'status' => 'open', 'revision' => 1,
        ]) !== 1) {
            throw new FinanceConflict;
        }

        return $this->find($operator, $id) ?? throw new FinanceConflict;
    }

    public function change(string $operator, string $id, int $expectedRevision, string $status): array
    {
        if ($this->periods($operator)->where('id', $id)->where('revision', $expectedRevision)
            ->update(['status' => $status, 'revision' => $expectedRevision + 1]) !== 1) {
            throw new FinanceConflict;
        }

        return $this->find($operator, $id) ?? throw new FinanceConflict;
    }

    public function holdOpen(string $operator, string $month): bool
    {
        return $this->periods($operator)->where('month', $month)->where('status', 'open')->sharedLock()->first(['id']) !== null;
    }

    private function snapshot(stdClass $row): array
    {
        return ['id' => $row->id, 'month' => $row->month, 'status' => $row->status, 'revision' => (int) $row->revision];
    }

    private function periods(string $operator): Builder
    {
        return $this->database->table('apollo_finance_periods')->where('operator_id', $operator);
    }
}
