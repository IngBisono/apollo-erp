<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Application\ExchangeRateStore;
use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\OperationLog;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\QueryException;
use stdClass;

final readonly class PostgresExchangeRateStore implements ExchangeRateStore
{
    public function __construct(private ConnectionInterface $database) {}

    public function find(string $operator, string $id): ?array
    {
        $row = $this->rates($operator)->where('id', $id)->first();

        return $row === null ? null : $this->snapshot($row);
    }

    public function list(string $operator, array $filters, int $page): array
    {
        $query = $this->rates($operator);
        if (isset($filters['from'])) {
            $query->where('rate_date', '>=', $filters['from']);
        }
        if (isset($filters['to'])) {
            $query->where('rate_date', '<=', $filters['to']);
        }
        if (isset($filters['status'])) {
            $query->where('status', $filters['status']);
        }
        $rows = $query->orderByDesc('rate_date')
            ->offset(($page - 1) * OperationLog::PAGE_SIZE)->limit(OperationLog::PAGE_SIZE + 1)->get();

        return PostgresOperationLog::page($rows->map($this->snapshot(...))->all(), $page);
    }

    public function propose(string $operator, string $id, string $date, string $rate): array
    {
        return $this->guarded(function () use ($operator, $id, $date, $rate): array {
            $this->database->table('apollo_finance_exchange_rates')->insert([
                'operator_id' => $operator, 'id' => $id, 'rate_date' => $date, 'rate' => $rate, 'status' => 'proposed', 'revision' => 1,
            ]);

            return $this->find($operator, $id) ?? throw new FinanceConflict;
        });
    }

    public function change(string $operator, string $id, int $expectedRevision, string $rate, string $status): array
    {
        return $this->guarded(function () use ($operator, $id, $expectedRevision, $rate, $status): array {
            if ($this->rates($operator)->where('id', $id)->where('revision', $expectedRevision)
                ->update(['rate' => $rate, 'status' => $status, 'revision' => $expectedRevision + 1]) !== 1) {
                throw new FinanceConflict;
            }

            return $this->find($operator, $id) ?? throw new FinanceConflict;
        });
    }

    public function approvedOn(string $operator, string $date): ?array
    {
        $row = $this->rates($operator)->where('rate_date', $date)->where('currency', 'USD')->where('status', 'approved')->sharedLock()->first();

        return $row === null ? null : $this->snapshot($row);
    }

    /** Turns a duplicated day and a rate already used by an entry into conflicts, inside a savepoint. */
    private function guarded(callable $write): array
    {
        try {
            return $this->database->transaction($write);
        } catch (QueryException $error) {
            if ($error->getCode() === '23505' || str_contains($error->getMessage(), 'A used exchange rate cannot change')) {
                throw new FinanceConflict;
            }

            throw $error;
        }
    }

    private function snapshot(stdClass $row): array
    {
        return ['id' => $row->id, 'rate_date' => $row->rate_date, 'currency' => $row->currency, 'rate' => (string) $row->rate,
            'status' => $row->status, 'revision' => (int) $row->revision];
    }

    private function rates(string $operator): Builder
    {
        return $this->database->table('apollo_finance_exchange_rates')->where('operator_id', $operator);
    }
}
