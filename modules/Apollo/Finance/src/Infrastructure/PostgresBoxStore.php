<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Application\BoxStore;
use Apollo\Finance\Application\OperationLog;
use Illuminate\Database\ConnectionInterface;
use stdClass;

/** The database functions are the ones that verify closings and deposits, so both sides always read the same balance. */
final readonly class PostgresBoxStore implements BoxStore
{
    public const MOVEMENT = ['entry_id', 'number', 'entry_date', 'description', 'label', 'amount', 'reverses_entry_id'];

    public function __construct(private ConnectionInterface $database) {}

    public function hold(string $operator, string $branchId, string $role): void
    {
        $this->database->select('SELECT apollo_finance_hold_box(?, ?, ?)', [$operator, $branchId, $role]);
    }

    public function closedThrough(string $operator, string $branchId, string $role): ?string
    {
        return $this->database->scalar('SELECT apollo_finance_closed_through(?, ?, ?)', [$operator, $branchId, $role]);
    }

    public function balance(string $operator, string $branchId, string $role, string $date): string
    {
        return $this->database->scalar('SELECT apollo_finance_box_balance(?, ?, ?, ?)::text', [$operator, $branchId, $role, $date]);
    }

    public function lowest(string $operator, string $branchId, string $role, string $date): string
    {
        return $this->database->scalar('SELECT apollo_finance_box_lowest(?, ?, ?, ?)::text', [$operator, $branchId, $role, $date]);
    }

    public function boxes(string $operator, ?string $branchId, string $today): array
    {
        $rows = $this->database->select(<<<'SQL'
            SELECT box.branch_id, split_part(box.role, '_', 1) AS type, box.currency, box.through::text AS balance_date,
                CASE WHEN box.through IS NOT NULL THEN apollo_finance_box_balance(box.operator_id, box.branch_id, box.role, box.through)::text END AS balance
            FROM (SELECT a.*, CASE WHEN a.role LIKE 'bank%' THEN ?::date ELSE apollo_finance_closed_through(a.operator_id, a.branch_id, a.role) END AS through
                FROM apollo_finance_accounts a WHERE a.operator_id = ? AND a.role IN ('cash_dop', 'cash_usd', 'bank_dop', 'bank_usd') AND (?::text IS NULL OR a.branch_id = ?)) box
            ORDER BY box.branch_id, type DESC, box.currency
            SQL, [$today, $operator, $branchId, $branchId]);

        return array_map(static fn (stdClass $row): array => (array) $row, $rows);
    }

    public function movements(string $operator, string $branchId, string $role, array $filters, int $page): array
    {
        $query = $this->database->table('apollo_finance_box_movements')->where('operator_id', $operator)->where('branch_id', $branchId)->where('role', $role);
        foreach (['from' => '>=', 'to' => '<='] as $bound => $comparison) {
            if (isset($filters[$bound])) {
                $query->where('entry_date', $comparison, $filters[$bound]);
            }
        }
        $rows = $query->orderByDesc('entry_date')->orderByDesc('line_id')->offset(($page - 1) * OperationLog::PAGE_SIZE)->limit(OperationLog::PAGE_SIZE + 1)
            ->get(self::MOVEMENT);

        return PostgresOperationLog::page($rows->map(static fn (stdClass $row): array => (array) $row)->all(), $page);
    }
}
