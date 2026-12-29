<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Application\DepositReversal;
use Apollo\Finance\Application\DepositStore;
use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\OperationLog;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\UniqueConstraintViolationException;
use stdClass;

final readonly class PostgresDepositStore implements DepositStore
{
    public function __construct(private ConnectionInterface $database) {}

    public function save(string $operator, array $deposit): void
    {
        $this->database->table('apollo_finance_deposits')->insert(['operator_id' => $operator, ...$deposit]);
    }

    public function find(string $operator, ?string $branchId, string $id): ?array
    {
        $row = $this->deposits($operator, $branchId)->where('deposit.id', $id)->first();

        return $row === null ? null : $this->snapshot($row);
    }

    public function list(string $operator, ?string $branchId, array $filters, int $page): array
    {
        $query = $this->deposits($operator, $branchId);
        foreach (['from' => '>=', 'to' => '<='] as $bound => $comparison) {
            if (isset($filters[$bound])) {
                $query->where('deposit.deposit_date', $comparison, $filters[$bound]);
            }
        }
        foreach (['branch_id', 'currency'] as $field) {
            if (isset($filters[$field])) {
                $query->where('deposit.'.$field, $filters[$field]);
            }
        }
        if (isset($filters['status'])) {
            $query->whereNull('reversal.deposit_id', not: $filters['status'] === 'reversed');
        }
        $rows = $query->orderByDesc('deposit.deposit_date')->orderByDesc('deposit.registered_at')->orderBy('deposit.id')
            ->offset(($page - 1) * OperationLog::PAGE_SIZE)->limit(OperationLog::PAGE_SIZE + 1)->get();

        return PostgresOperationLog::page($rows->map($this->snapshot(...))->all(), $page);
    }

    public function reverse(string $operator, string $id, array $reversal): void
    {
        try {
            $this->database->table('apollo_finance_deposit_reversals')->insert(['operator_id' => $operator, 'deposit_id' => $id, ...$reversal]);
        } catch (UniqueConstraintViolationException) {
            throw new FinanceConflict('The deposit is already reversed.');
        }
    }

    private function deposits(string $operator, ?string $branchId): Builder
    {
        return $this->database->table('apollo_finance_deposits as deposit')
            ->join('apollo_finance_entries as entry', static function ($join): void {
                $join->on('entry.operator_id', '=', 'deposit.operator_id')->on('entry.id', '=', 'deposit.entry_id');
            })
            ->leftJoin('apollo_finance_deposit_reversals as reversal', static function ($join): void {
                $join->on('reversal.operator_id', '=', 'deposit.operator_id')->on('reversal.deposit_id', '=', 'deposit.id');
            })
            ->leftJoin('apollo_finance_entries as reversal_entry', static function ($join): void {
                $join->on('reversal_entry.operator_id', '=', 'reversal.operator_id')->on('reversal_entry.id', '=', 'reversal.entry_id');
            })
            ->where('deposit.operator_id', $operator)
            ->when($branchId !== null, static fn (Builder $query): Builder => $query->where('deposit.branch_id', $branchId))
            ->select(['deposit.*', 'entry.number', 'entry.rate', 'reversal.entry_id as reversal_entry_id', 'reversal.reversal_date', 'reversal_entry.number as reversal_number'])
            ->selectRaw(SecondPersonRequest::select(DepositReversal::KIND, 'deposit'));
    }

    private function snapshot(stdClass $row): array
    {
        $reversed = $row->reversal_entry_id !== null;

        return [
            'id'                    => $row->id, 'number' => $row->number, 'status' => $reversed ? 'reversed' : 'registered', 'revision' => $reversed ? 2 : 1, 'entry_id' => $row->entry_id,
            'branch_id'             => $row->branch_id, 'currency' => $row->currency, 'rate' => $row->rate, 'amount' => $row->amount, 'deposit_date' => $row->deposit_date, 'reference' => $row->reference,
            'registered_by_user_id' => (int) $row->registered_by_user_id, 'registered_at' => SecondPersonRequest::utc($row->registered_at),
            'reversal'              => SecondPersonRequest::read($row->deposit_reversal, $row->reversal_entry_id, $row->reversal_number, $row->reversal_date),
        ];
    }
}
