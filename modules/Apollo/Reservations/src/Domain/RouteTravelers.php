<?php

declare(strict_types=1);

namespace Apollo\Reservations\Domain;

final class RouteTravelers
{
    /**
     * @param  array<string, mixed>  $route
     * @param  array<string, mixed>  $header
     * @return array{lead_name: string, adults: int, children: int, infants: int}
     */
    public static function effective(array $route, array $header): array
    {
        return [
            'lead_name' => $route['lead_name'] ?? $header['holder_name'],
            'adults'    => $route['adults'] ?? $header['adults'],
            'children'  => $route['children'] ?? $header['children'],
            'infants'   => $route['infants'] ?? $header['infants'],
        ];
    }
}
