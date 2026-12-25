<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Application\EntryStore;
use Apollo\Finance\Application\OperationLog;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use stdClass;

final readonly class PostgresEntryStore implements EntryStore
{
    public function __construct(private ConnectionInterface $database) {}

    public function company(string $operator): ?int
    {
        $company = $this->database->table('apollo_finance_books')->where('operator_id', $operator)->value('company_id');

        return $company === null ? null : (int) $company;
    }

    public function hasBranch(string $operator, string $branchId): bool
    {
        return $this->database->table('apollo_finance_journals')->where('operator_id', $operator)->where('branch_id', $branchId)->exists();
    }

    public function resolve(string $operator, ?string $branchId, string $journal, array $accounts): array
    {
        $scope = fn (string $table): Builder => $this->database->table($table)->where('operator_id', $operator)
            ->whereIn('branch_id', array_unique(['', $branchId ?? '']))->orderBy('branch_id');
        $journalId = $scope('apollo_finance_journals')->where('role', $journal)->get(['journal_id'])->last()?->journal_id;

        return [
            'journal_id' => $journalId === null ? null : (int) $journalId,
            // The account of the branch comes last and wins over a shared one with the same role.
            'accounts' => $scope('apollo_finance_accounts')->whereIn('role', $accounts)->get()
                ->mapWithKeys(static fn (stdClass $row): array => [$row->role => ['account_id' => (int) $row->account_id, 'currency' => $row->currency]])->all(),
        ];
    }

    public function seal(string $operator, array $entry): void
    {
        $this->database->table('apollo_finance_entries')->insert(['operator_id' => $operator, ...$entry]);
    }

    public function find(string $operator, ?string $branchId, string $id): ?array
    {
        $row = $this->entries($operator, $branchId)->where('id', $id)->first();

        return $row === null ? null : $this->snapshot($row);
    }

    public function list(string $operator, ?string $branchId, array $filters, int $page): array
    {
        $query = $this->entries($operator, $branchId);
        if (isset($filters['from'])) {
            $query->where('entry_date', '>=', $filters['from']);
        }
        if (isset($filters['to'])) {
            $query->where('entry_date', '<=', $filters['to']);
        }
        if (isset($filters['journal'])) {
            $query->where('journal', $filters['journal']);
        }
        $rows = $query->orderByDesc('entry_date')->orderByDesc('number')
            ->offset(($page - 1) * OperationLog::PAGE_SIZE)->limit(OperationLog::PAGE_SIZE + 1)->get();

        return PostgresOperationLog::page($rows->map($this->snapshot(...))->all(), $page);
    }

    public function accountRoles(string $operator): array
    {
        return $this->database->table('apollo_finance_accounts')->where('operator_id', $operator)->pluck('role', 'account_id')->all();
    }

    private function snapshot(stdClass $row): array
    {
        return ['id'    => $row->id, 'move_id' => (int) $row->move_id, 'number' => $row->number, 'journal' => $row->journal,
            'branch_id' => $row->branch_id, 'entry_date' => $row->entry_date, 'currency' => $row->currency, 'rate_id' => $row->rate_id, 'rate' => $row->rate];
    }

    /** A member limited to one branch never sees the entries of another one nor those shared by the operator. */
    private function entries(string $operator, ?string $branchId): Builder
    {
        return $this->database->table('apollo_finance_entries')->where('operator_id', $operator)
            ->when($branchId !== null, static fn (Builder $query): Builder => $query->where('branch_id', $branchId));
    }
}
