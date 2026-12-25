<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

interface ReceiptStore
{
    /** @param array<string, mixed> $receipt */
    public function save(string $operator, array $receipt): void;

    /** With its reversal, if somebody asked for it and nobody rejected it. */
    public function find(string $operator, ?string $branchId, string $id): ?array;

    /** @param array{from?: string, to?: string, agency_id?: string, reservation_id?: string, branch_id?: string, method?: string, currency?: string, status?: string, unapplied?: string} $filters */
    public function list(string $operator, ?string $branchId, array $filters, int $page): array;

    /** @return list<string> Branches with a cash box and a bank in every currency. */
    public function branches(string $operator, ?string $branchId): array;

    /** Makes everything that uses the money of one receipt wait until the transaction ends. */
    public function hold(string $operator, string $id): void;

    /**
     * @param  array{approval_id: string, entry_id: string, reversal_date: string, reversed_by_user_id: int, reversed_at: string}  $reversal
     *
     * @throws FinanceConflict when it was already reversed
     */
    public function reverse(string $operator, string $id, array $reversal): void;
}
