<?php

declare(strict_types=1);

namespace Apollo\Reservations\Domain;

/** Shared operational status fallback and shape projection for reservation views. */
final class OperationalStatusProjection
{
    /** @var array{mission: 'none', planning_status: null, execution_status: null} */
    public const NO_MISSION = ['mission' => 'none', 'planning_status' => null, 'execution_status' => null];

    /**
     * @param  array<string, array{mission: 'open'|'withdrawn', planning_status: string, execution_status: string}>  $statuses
     * @return array{mission: 'none', planning_status: null, execution_status: null}|array{mission: 'open'|'withdrawn', planning_status: string, execution_status: string}
     */
    public static function forKey(array $statuses, string $key): array
    {
        return $statuses[$key] ?? self::NO_MISSION;
    }

    /**
     * @param  array<string, mixed>  $reservation
     * @param  array<string, array{mission: 'open'|'withdrawn', planning_status: string, execution_status: string}>  $statuses
     * @return array<string, mixed>
     */
    public static function forReservation(array $reservation, array $statuses): array
    {
        if ($reservation['type'] === 'transfer') {
            return [
                'reservation_id' => $reservation['id'],
                'type'           => 'transfer',
                'routes'         => array_map(
                    static fn (array $route): array => [
                        'route_id'    => $route['id'],
                        'operational' => self::forKey($statuses, $route['id']),
                    ],
                    $reservation['routes'],
                ),
            ];
        }

        return [
            'reservation_id' => $reservation['id'],
            'type'           => 'excursion',
            'operational'    => self::forKey($statuses, $reservation['id']),
        ];
    }
}
