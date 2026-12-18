<?php

declare(strict_types=1);

namespace Apollo\Reservations\Contracts;

interface OperationalRouteDirectory
{
    /**
     * Batch-loads transfer route details (excluding pricing, rates, totals, commercial terms and email)
     * for a single America/Santo_Domingo business date, keyed by route ID.
     *
     * @return array<string, array{
     *     reservation_id: string,
     *     route_id: string,
     *     branch_id: ?string,
     *     code: string,
     *     holder_name: string,
     *     lead_name: string,
     *     kind: string,
     *     adults: int,
     *     children: int,
     *     infants: int,
     *     language: ?string,
     *     phone: ?string,
     *     public_notes: ?string,
     *     internal_notes: ?string,
     *     origin_name: ?string,
     *     destination_name: ?string,
     *     scheduled_at: string,
     *     sort_instant: string,
     *     business_date: string,
     *     mode: string,
     *     flight: ?string
     * }>
     */
    public function byBusinessDate(string $operator, ?string $branchId, string $businessDate, ?string $mode = null): array;

    /**
     * Batch-loads transfer route details (excluding pricing, rates, totals, commercial terms and email)
     * for specific route IDs, keyed by route ID.
     *
     * @param  list<string>  $routeIds
     * @return array<string, array{
     *     reservation_id: string,
     *     route_id: string,
     *     branch_id: ?string,
     *     code: string,
     *     holder_name: string,
     *     lead_name: string,
     *     kind: string,
     *     adults: int,
     *     children: int,
     *     infants: int,
     *     language: ?string,
     *     phone: ?string,
     *     public_notes: ?string,
     *     internal_notes: ?string,
     *     origin_name: ?string,
     *     destination_name: ?string,
     *     scheduled_at: string,
     *     sort_instant: string,
     *     business_date: string,
     *     mode: string,
     *     flight: ?string
     * }>
     */
    public function byRouteIds(string $operator, ?string $branchId, array $routeIds): array;
}
