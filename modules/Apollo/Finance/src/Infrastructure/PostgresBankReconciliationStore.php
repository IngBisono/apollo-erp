<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Application\BankReconciliationStore;
use Apollo\Finance\Application\BankReopening;
use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\OperationLog;
use Apollo\Finance\Domain\TreasuryBox;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\UniqueConstraintViolationException;
use stdClass;

final readonly class PostgresBankReconciliationStore implements BankReconciliationStore
{
    private const TABLE = 'apollo_finance_bank_reconciliations';

    public function __construct(private ConnectionInterface $database) {}

    public function open(string $operator, TreasuryBox $bank, array $reconciliation): void
    {
        $this->onlyOpen(fn (): bool => $this->database->table(self::TABLE)->insert(['operator_id' => $operator, 'branch_id' => $bank->branchId, 'currency' => $bank->currency,
            ...$reconciliation, 'items'                                                           => json_encode($reconciliation['items'], JSON_THROW_ON_ERROR), 'status' => 'open', 'revision' => 1]));
    }

    public function find(string $operator, ?string $branchId, string $id): ?array
    {
        $row = $this->sheets($operator, $branchId)->where('sheet.id', $id)->first();

        return $row === null ? null : $this->snapshot($row);
    }

    public function list(string $operator, ?string $branchId, array $filters, int $page): array
    {
        $query = $this->sheets($operator, $branchId);
        foreach (['from' => '>=', 'to' => '<='] as $bound => $comparison) {
            if (isset($filters[$bound])) {
                $query->where('sheet.statement_date', $comparison, $filters[$bound]);
            }
        }
        foreach (['branch_id', 'currency', 'status'] as $field) {
            if (isset($filters[$field])) {
                $query->where('sheet.'.$field, $filters[$field]);
            }
        }
        $rows = $query->orderByDesc('sheet.statement_date')->orderByDesc('sheet.opened_at')->orderBy('sheet.id')
            ->offset(($page - 1) * OperationLog::PAGE_SIZE)->limit(OperationLog::PAGE_SIZE + 1)->get();

        return PostgresOperationLog::page($rows->map($this->snapshot(...))->all(), $page);
    }

    public function last(string $operator, TreasuryBox $bank): ?array
    {
        $row = $this->sheets($operator, $bank->branchId)->where('sheet.currency', $bank->currency)->where('sheet.status', 'closed')->orderByDesc('sheet.statement_date')->first();

        return $row === null ? null : $this->snapshot($row);
    }

    public function marked(string $operator, string $id): array
    {
        return self::ids($this->database->table(self::TABLE)->where('operator_id', $operator)->where('id', $id)->value('entry_ids') ?? '{}');
    }

    public function available(string $operator, TreasuryBox $bank, string $date, array $entryIds): int
    {
        return (int) $this->database->scalar('SELECT count(*) FROM apollo_finance_unreconciled(?, ?, ?, ?) u WHERE u.entry_id = ANY (?::uuid[])', [$operator, $bank->branchId, $bank->role, $date, self::literal($entryIds)]);
    }

    public function revise(string $operator, string $id, int $expectedRevision, array $changes): void
    {
        $this->change($operator, $id, $expectedRevision, [...$changes, 'items' => json_encode($changes['items'], JSON_THROW_ON_ERROR), 'entry_ids' => self::literal($changes['entry_ids'])]);
    }

    public function close(string $operator, string $id, int $expectedRevision, int $userId, string $closedAt): void
    {
        $sheet = $this->database->table('apollo_finance_bank_sheets')->where('operator_id', $operator)->where('id', $id)->first(['book', 'transit']) ?? throw new FinanceConflict;
        $this->change($operator, $id, $expectedRevision, ['status' => 'closed', 'closed_by_user_id' => $userId, 'closed_at' => $closedAt, 'book_balance' => $sheet->book, 'transit_ids' => $sheet->transit]);
    }

    public function discard(string $operator, string $id, int $expectedRevision): void
    {
        $this->change($operator, $id, $expectedRevision, ['status' => 'discarded']);
    }

    public function reopen(string $operator, string $id, int $expectedRevision): void
    {
        $this->onlyOpen(fn () => $this->change($operator, $id, $expectedRevision, ['status' => 'open', 'closed_by_user_id' => null, 'closed_at' => null, 'book_balance' => null, 'transit_ids' => null]));
    }

    public function movements(string $operator, string $id, string $state, int $page): array
    {
        $rows = $this->database->table('apollo_finance_bank_sheets as sheet')->join('apollo_finance_box_movements as movement', static function ($join): void {
            $join->on('movement.operator_id', '=', 'sheet.operator_id')->on('movement.branch_id', '=', 'sheet.branch_id')->on('movement.role', '=', 'sheet.role');
        })->where('sheet.operator_id', $operator)->where('sheet.id', $id)->whereRaw('movement.entry_id = ANY (sheet.'.($state === 'marked' ? 'entry_ids' : 'transit').')')
            ->orderByDesc('movement.entry_date')->orderByDesc('movement.line_id')->offset(($page - 1) * OperationLog::PAGE_SIZE)->limit(OperationLog::PAGE_SIZE + 1)
            ->get(array_map(static fn (string $column): string => 'movement.'.$column, PostgresBoxStore::MOVEMENT));

        return PostgresOperationLog::page($rows->map(static fn (stdClass $row): array => (array) $row)->all(), $page);
    }

    /** @param array<string, mixed> $changes */
    private function change(string $operator, string $id, int $expectedRevision, array $changes): void
    {
        if ($this->database->table(self::TABLE)->where('operator_id', $operator)->where('id', $id)->where('revision', $expectedRevision)->update([...$changes, 'revision' => $expectedRevision + 1]) !== 1) {
            throw new FinanceConflict('The reconciliation has changed.');
        }
    }

    private function onlyOpen(callable $write): void
    {
        try {
            $write();
        } catch (UniqueConstraintViolationException) {
            throw new FinanceConflict('The bank already has an open reconciliation.');
        }
    }

    private function sheets(string $operator, ?string $branchId): Builder
    {
        return $this->database->table('apollo_finance_bank_sheets as sheet')->where('sheet.operator_id', $operator)
            ->when($branchId !== null, static fn (Builder $query): Builder => $query->where('sheet.branch_id', $branchId))
            ->select('sheet.*')->selectRaw(SecondPersonRequest::select(BankReopening::KIND, 'sheet'));
    }

    private function snapshot(stdClass $row): array
    {
        return [
            'id'                 => $row->id, 'status' => $row->status, 'revision' => (int) $row->revision, 'branch_id' => $row->branch_id, 'currency' => $row->currency,
            'statement_date'     => $row->statement_date, 'statement_balance' => $row->statement_balance, 'book_balance' => $row->book,
            'marked_amount'      => $row->marked_amount, 'marked_count' => count(self::ids($row->entry_ids)), 'in_transit_amount' => $row->transit_amount, 'in_transit_count' => count(self::ids($row->transit)),
            'items'              => array_map(static fn (array $item): array => ['amount' => $item['amount'], 'reason' => $item['reason']], json_decode($row->items, true, flags: JSON_THROW_ON_ERROR)),
            'items_amount'       => $row->items_amount, 'unexplained_amount' => $row->unexplained_amount,
            'opened_by_user_id'  => (int) $row->opened_by_user_id, 'opened_at' => SecondPersonRequest::utc($row->opened_at),
            'closed_by_user_id'  => $row->closed_by_user_id === null ? null : (int) $row->closed_by_user_id, 'closed_at' => $row->closed_at === null ? null : SecondPersonRequest::utc($row->closed_at),
            'reopening'          => SecondPersonRequest::read($row->bank_reopening),
        ];
    }

    /** @param list<string> $ids */
    private static function literal(array $ids): string
    {
        return '{'.implode(',', $ids).'}';
    }

    /** @return list<string> */
    private static function ids(string $literal): array
    {
        return $literal === '{}' ? [] : explode(',', trim($literal, '{}'));
    }
}
