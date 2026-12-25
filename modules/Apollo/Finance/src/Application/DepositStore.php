<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

interface DepositStore
{
    /** @param array<string, mixed> $deposit */
    public function save(string $operator, array $deposit): void;

    /** With the last request to reverse it. */
    public function find(string $operator, ?string $branchId, string $id): ?array;

    /** @param array{from?: string, to?: string, branch_id?: string, currency?: string, status?: string} $filters */
    public function list(string $operator, ?string $branchId, array $filters, int $page): array;

    /** @param array{approval_id: string, entry_id: string, reversal_date: string, reversed_by_user_id: int, reversed_at: string} $reversal */
    public function reverse(string $operator, string $id, array $reversal): void;
}
