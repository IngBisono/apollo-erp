<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

interface InvoiceStore
{
    /** @param list<string> $serviceIds @return list<string> The ones already in an invoice. */
    public function invoiced(string $operator, array $serviceIds): array;

    /**
     * @param  array<string, mixed>  $invoice
     * @param  non-empty-list<array<string, mixed>>  $lines
     *
     * @throws FinanceConflict when another invoice took one of the services
     */
    public function save(string $operator, array $invoice, array $lines): void;

    public function find(string $operator, ?string $branchId, string $id): ?array;

    /** @return list<array<string, mixed>> */
    public function lines(string $operator, string $id): array;

    /** @param array{from?: string, to?: string, agency_id?: string, currency?: string} $filters */
    public function list(string $operator, ?string $branchId, array $filters, int $page): array;

    /** @return array<string, int> Earliest invoiced revision of each reservation. */
    public function invoicedRevisions(string $operator, ?string $branchId): array;

    /** @param list<string> $reservationIds @return list<array<string, mixed>> Lines with the identity of their invoice, newest first. */
    public function linesOfReservations(string $operator, ?string $branchId, array $reservationIds): array;
}
