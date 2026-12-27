<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

interface CashClosingStore
{
    /** @param array<string, mixed> $closing */
    public function save(string $operator, array $closing): void;

    /** With the last request to post its difference and to reopen it. */
    public function find(string $operator, ?string $branchId, string $id): ?array;

    /** @param array{from?: string, to?: string, branch_id?: string, currency?: string, status?: string} $filters */
    public function list(string $operator, ?string $branchId, array $filters, int $page): array;

    /** @param array{approval_id: string, entry_id: string, adjusted_by_user_id: int, adjusted_at: string} $adjustment */
    public function adjust(string $operator, string $id, array $adjustment): void;

    /** @param array{approval_id: string, reopened_by_user_id: int, reopened_at: string} $reopening */
    public function reopen(string $operator, string $id, array $reopening): void;
}
