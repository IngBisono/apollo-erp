<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

/** What suppliers are owed, read from posted invoices, voids, payments and active applications. */
interface PayableStore
{
    /** @param array{from?: string, to?: string, invoice_id?: string, supplier_id?: string, currency?: string, status?: string} $filters */
    public function invoices(string $operator, ?string $branchId, array $filters, int $page): array;

    /**
     * Movements of one supplier in one currency, the last one first, each one with the balance it left.
     *
     * @param  array{supplier_id: string, currency: string, from?: string, to?: string}  $filters
     */
    public function movements(string $operator, ?string $branchId, array $filters, int $page): array;

    /**
     * Totals of one supplier in one currency, whatever the dates.
     *
     * @param  array{supplier_id: string, currency: string}  $filters
     * @return array<string, string>
     */
    public function summary(string $operator, ?string $branchId, array $filters): array;

    /** Open balances by supplier and currency, by days since the date of each invoice. @param array{supplier_id?: string, currency?: string} $filters */
    public function aging(string $operator, ?string $branchId, string $today, array $filters, int $page): array;
}
