<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\ServicePeriod;

interface SupplierInvoiceStore
{
    /**
     * @param  list<string>  $serviceIds
     * @return list<string> The ones in an invoice that was neither rejected nor voided.
     */
    public function invoiced(string $operator, array $serviceIds): array;

    /**
     * @param  array<string, mixed>  $invoice
     * @param  list<array<string, mixed>>  $lines
     *
     * @throws FinanceConflict when the supplier already has that number or a service is in another invoice
     */
    public function save(string $operator, array $invoice, array $lines): void;

    /** @param array<string, mixed> $posting */
    public function post(string $operator, string $id, array $posting): void;

    /**
     * @param  array<string, mixed>  $void
     *
     * @throws FinanceConflict when it is already voided
     */
    public function void(string $operator, string $id, array $void): void;

    /** A member limited to one branch never sees an invoice with services of several. */
    public function find(string $operator, ?string $branchId, string $id): ?array;

    /** @param array{status?: string, supplier_id?: string, currency?: string, from?: string, to?: string} $filters */
    public function list(string $operator, ?string $branchId, array $filters, int $page): array;

    /** @return list<array<string, mixed>> */
    public function lines(string $operator, string $id): array;

    /** Lines of the period in invoices that were neither rejected nor voided, with their invoice. @return list<array<string, mixed>> */
    public function linesBetween(string $operator, ?string $branchId, ServicePeriod $period, ?string $supplierId): array;
}
