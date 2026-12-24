<?php

declare(strict_types=1);

namespace Apollo\Reservations\Contracts;

interface OperationalStatusDirectory
{
    /**
     * Batch-loads the operational state of transfer routes, without driver, vehicle or supplier.
     * Routes that have no mission are absent from the result.
     *
     * @param  list<string>  $routeIds
     * @return array<string, array{mission: 'open'|'withdrawn', planning_status: string, execution_status: string}> Keyed by route ID.
     */
    public function byRouteIds(string $operator, array $routeIds): array;

    /**
     * Batch-loads the operational state of excursion reservations, without driver, vehicle or supplier.
     * Excursion reservations that have no mission are absent from the result.
     *
     * @param  list<string>  $reservationIds
     * @return array<string, array{mission: 'open'|'withdrawn', planning_status: string, execution_status: string}> Keyed by reservation ID.
     */
    public function byExcursionReservationIds(string $operator, array $reservationIds): array;
}
