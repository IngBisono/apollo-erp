<?php

declare(strict_types=1);

namespace Apollo\Reservations\Domain;

/**
 * External voucher projection constructed exclusively via an explicit field allowlist.
 * Never exposes internal notes, pricing, rates, totals, sellers, suppliers, internal IDs or contact details.
 */
final class VoucherProjection
{
    /** @param array<string, mixed> $reservation @return array<string, mixed> */
    public static function fromReservation(array $reservation): array
    {
        $isAgency = ($reservation['source'] ?? null) === 'agency';
        $routes = [];
        foreach ($reservation['routes'] as $route) {
            $routes[] = [
                'classification'   => $route['classification'],
                'mode'             => $route['mode'],
                'origin_name'      => $route['origin_name'] ?? null,
                'destination_name' => $route['destination_name'] ?? null,
                'scheduled_at'     => $route['scheduled_at'],
                'flight'           => $route['flight'],
            ];
        }

        return [
            'code'             => $reservation['code'],
            'revision'         => $reservation['revision'],
            'holder_name'      => $reservation['holder_name'],
            'members'          => array_values($reservation['members']),
            'adults'           => $reservation['adults'],
            'children'         => $reservation['children'],
            'infants'          => $reservation['infants'],
            'public_notes'     => $reservation['public_notes'],
            'agency_name'      => $isAgency ? ($reservation['agency_name'] ?? null) : null,
            'agency_reference' => $isAgency ? ($reservation['agency_reference'] ?? null) : null,
            'routes'           => $routes,
        ];
    }
}
