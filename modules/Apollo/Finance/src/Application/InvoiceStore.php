<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

interface InvoiceStore
{
    /** @param list<string> $serviceIds @return list<string> The ones in an invoice that no credit note took back. */
    public function invoiced(string $operator, array $serviceIds): array;

    /**
     * @param  array<string, mixed>  $invoice
     * @param  non-empty-list<array<string, mixed>>  $lines
     *
     * @throws FinanceConflict when another invoice took one of the services
     */
    public function save(string $operator, array $invoice, array $lines): void;

    public function find(string $operator, ?string $branchId, string $id): ?array;

    /** @return list<array<string, mixed>> With the position of each one and the credit note that took it back, if any. */
    public function lines(string $operator, string $id): array;

    /** @param array{from?: string, to?: string, agency_id?: string, currency?: string} $filters */
    public function list(string $operator, ?string $branchId, array $filters, int $page): array;

    /** @param list<string> $ids @return array<string, string> Credited amount of the invoices that have any. */
    public function credited(string $operator, array $ids): array;

    /** @return array<string, int> Earliest invoiced revision of each reservation, without credited lines. */
    public function invoicedRevisions(string $operator, ?string $branchId): array;

    /** @param list<string> $reservationIds @return list<array<string, mixed>> Lines not credited, with the identity of their invoice, newest first. */
    public function linesOfReservations(string $operator, ?string $branchId, array $reservationIds): array;
}
