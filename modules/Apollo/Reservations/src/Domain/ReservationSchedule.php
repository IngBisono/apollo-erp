<?php

declare(strict_types=1);

namespace Apollo\Reservations\Domain;

use DateTimeImmutable;

/** The dates, times, places, excursion and shift that a suspended reservation must change before reactivation. */
final class ReservationSchedule
{
    /** @param array<string, mixed> $reservation @return list<list<string>> */
    public static function fromSnapshot(array $reservation): array
    {
        return self::ordered($reservation['type'] === 'excursion'
            ? [[$reservation['excursion']['excursion_id'], $reservation['excursion']['service_date'], $reservation['excursion']['shift_id']]]
            : array_map(static fn (array $route): array => self::route(
                $route['origin_id'], $route['destination_id'], new DateTimeImmutable($route['scheduled_at']),
            ), $reservation['routes']));
    }

    /** @param list<ReservationRouteInput> $routes @return list<list<string>> */
    public static function fromInput(array $routes, ?ExcursionReservationInput $excursion): array
    {
        return self::ordered($excursion !== null
            ? [[$excursion->excursionId, $excursion->serviceDate, $excursion->shiftId]]
            : array_map(static fn (ReservationRouteInput $route): array => self::route(
                $route->originId, $route->destinationId, $route->scheduledAt,
            ), $routes));
    }

    /** @return list<string> */
    private static function route(string $originId, string $destinationId, DateTimeImmutable $scheduledAt): array
    {
        // Snapshots keep second precision.
        return [$originId, $destinationId, ReservationText::formatBusinessInstant($scheduledAt)];
    }

    /** @param list<list<string>> $services @return list<list<string>> */
    private static function ordered(array $services): array
    {
        // Reordering the same routes is not a reschedule.
        sort($services);

        return $services;
    }
}
