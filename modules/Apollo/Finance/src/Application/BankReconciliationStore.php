<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\TreasuryBox;

interface BankReconciliationStore
{
    /**
     * @param  array{id: string, statement_date: string, statement_balance: string, items: list<array{amount: string, reason: string}>, opened_by_user_id: int, opened_at: string}  $reconciliation
     *
     * @throws FinanceConflict when the bank already has an open one
     */
    public function open(string $operator, TreasuryBox $bank, array $reconciliation): void;

    /** With what the ledger says and the last request to reopen it. */
    public function find(string $operator, ?string $branchId, string $id): ?array;

    /** @param array{from?: string, to?: string, branch_id?: string, currency?: string, status?: string} $filters */
    public function list(string $operator, ?string $branchId, array $filters, int $page): array;

    /** The closed one with the latest statement. */
    public function last(string $operator, TreasuryBox $bank): ?array;

    /** @return list<string> Entries that were marked in it. */
    public function marked(string $operator, string $id): array;

    /**
     * How many of the entries are movements of the bank up to a day that no closed reconciliation has.
     *
     * @param  list<string>  $entryIds
     */
    public function available(string $operator, TreasuryBox $bank, string $date, array $entryIds): int;

    /**
     * @param  array{statement_date: string, statement_balance: string, items: list<array{amount: string, reason: string}>, entry_ids: list<string>}  $changes
     *
     * @throws FinanceConflict when somebody changed it first
     */
    public function revise(string $operator, string $id, int $expectedRevision, array $changes): void;

    /** Keeps the balance of the ledger and what was in transit. */
    public function close(string $operator, string $id, int $expectedRevision, int $userId, string $closedAt): void;

    public function discard(string $operator, string $id, int $expectedRevision): void;

    /** @throws FinanceConflict when the bank has another open one */
    public function reopen(string $operator, string $id, int $expectedRevision): void;

    /** @param string $state `marked` or `in_transit` */
    public function movements(string $operator, string $id, string $state, int $page): array;
}
