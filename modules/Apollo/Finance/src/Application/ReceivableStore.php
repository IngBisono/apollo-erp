<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

/** What customers owe, read from the invoices, notes, receipts and applications. It keeps no balance of its own. */
interface ReceivableStore
{
    /** @param array{from?: string, to?: string, invoice_id?: string, agency_id?: string, reservation_id?: string, currency?: string, status?: string, overdue?: string} $filters */
    public function invoices(string $operator, ?string $branchId, string $today, array $filters, int $page): array;

    /**
     * Movements of one customer in one currency, the last one first, each one with the balance it left.
     *
     * @param  array{agency_id?: string, reservation_id?: string, currency: string, from?: string, to?: string}  $filters
     */
    public function movements(string $operator, ?string $branchId, array $filters, int $page): array;

    /**
     * Totals of one customer in one currency, whatever the dates.
     *
     * @param  array{agency_id?: string, reservation_id?: string, currency: string}  $filters
     * @return array<string, string>
     */
    public function summary(string $operator, ?string $branchId, string $today, array $filters): array;

    /** Open balances by customer and currency, by days since the due date of each invoice. @param array{agency_id?: string, reservation_id?: string, currency?: string} $filters */
    public function aging(string $operator, ?string $branchId, string $today, array $filters, int $page): array;
}
