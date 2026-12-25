<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

interface ExchangeRateStore
{
    public function find(string $operator, string $id): ?array;

    /** @param array{from?: string, to?: string, status?: string} $filters */
    public function list(string $operator, array $filters, int $page): array;

    /** @throws FinanceConflict when the day already has a rate */
    public function propose(string $operator, string $id, string $date, string $rate): array;

    /** @throws FinanceConflict when the revision changed or an entry already uses the rate */
    public function change(string $operator, string $id, int $expectedRevision, string $rate, string $status): array;

    /** Locks the approved rate of the day until the transaction ends, so nobody can change it meanwhile. */
    public function approvedOn(string $operator, string $date): ?array;
}
