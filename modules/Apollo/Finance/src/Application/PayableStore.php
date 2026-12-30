<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

/** What suppliers are owed, read from posted invoices, voids, payments and active applications. */
interface PayableStore
{
    /** @param array{from?: string, to?: string, invoice_id?: string, supplier_id?: string, currency?: string, status?: string} $filters */
    public function invoices(string $operator, ?string $branchId, array $filters, int $page): array;
}
