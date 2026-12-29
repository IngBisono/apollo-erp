<?php

declare(strict_types=1);

namespace Apollo\Reservations\Contracts;

interface OperationalRouteDirectory
{
    /**
     * Batch-loads transfer route details (excluding pricing, rates, totals, commercial terms and email)
     * for America/Santo_Domingo business dates, keyed by route ID, with a fixed number of queries.
     *
     * @param  list<string>  $businessDates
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
     *     origin_id: string,
     *     destination_id: string,
     *     origin_name: ?string,
     *     destination_name: ?string,
     *     scheduled_at: string,
     *     sort_instant: string,
     *     business_date: string,
     *     mode: string,
     *     flight: ?string
     * }>
     */
    public function byBusinessDates(string $operator, ?string $branchId, array $businessDates): array;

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
     *     origin_id: string,
     *     destination_id: string,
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

    /**
     * Batch-loads excursion reservation details (excluding pricing, totals, commercial terms, supplier and email)
     * for a single America/Santo_Domingo business date, keyed by reservation ID. A sale by unit only gives its number and type.
     *
     * @return array<string, array{
     *     reservation_id: string,
     *     branch_id: ?string,
     *     code: string,
     *     holder_name: string,
     *     adults: int,
     *     children: int,
     *     infants: int,
     *     language: ?string,
     *     phone: ?string,
     *     public_notes: ?string,
     *     internal_notes: ?string,
     *     excursion_id: string,
     *     excursion_name: string,
     *     shift_id: string,
     *     shift_name: string,
     *     shift_time: string,
     *     service_date: string,
     *     lodging_id: ?string,
     *     lodging_name: ?string,
     *     pickup_time: ?string,
     *     pickup_location: ?string,
     *     pickup_instructions: ?string,
     *     pickup_pending: bool,
     *     details: ?string,
     *     units: ?array{name: string, count: int},
     *     scheduled_at: string,
     *     sort_instant: string,
     *     business_date: string
     * }>
     */
    public function excursionsByBusinessDate(string $operator, ?string $branchId, string $businessDate): array;

    /**
     * Batch-loads excursion reservation details (excluding pricing, totals, commercial terms, supplier and email)
     * for specific reservation IDs, keyed by reservation ID.
     *
     * @param  list<string>  $reservationIds
     * @return array<string, array{
     *     reservation_id: string,
     *     branch_id: ?string,
     *     code: string,
     *     holder_name: string,
     *     adults: int,
     *     children: int,
     *     infants: int,
     *     language: ?string,
     *     phone: ?string,
     *     public_notes: ?string,
     *     internal_notes: ?string,
     *     excursion_id: string,
     *     excursion_name: string,
     *     shift_id: string,
     *     shift_name: string,
     *     shift_time: string,
     *     service_date: string,
     *     lodging_id: ?string,
     *     lodging_name: ?string,
     *     pickup_time: ?string,
     *     pickup_location: ?string,
     *     pickup_instructions: ?string,
     *     pickup_pending: bool,
     *     details: ?string,
     *     units: ?array{name: string, count: int},
     *     scheduled_at: string,
     *     sort_instant: string,
     *     business_date: string
     * }>
     */
    public function excursionsByReservationIds(string $operator, ?string $branchId, array $reservationIds): array;
}
