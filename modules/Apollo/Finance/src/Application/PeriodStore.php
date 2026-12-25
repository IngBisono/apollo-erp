<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

interface PeriodStore
{
    public function find(string $operator, string $id): ?array;

    /** @param array{status?: string} $filters */
    public function list(string $operator, array $filters, int $page): array;

    /** @throws FinanceConflict when the month already has a period */
    public function open(string $operator, string $id, string $month): array;

    /** @throws FinanceConflict when the revision changed */
    public function change(string $operator, string $id, int $expectedRevision, string $status): array;

    /** Locks the open period of the month until the transaction ends, so nobody can close it meanwhile. */
    public function holdOpen(string $operator, string $month): bool;
}
