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
        foreach ($reservation['routes'] ?? [] as $route) {
            $routes[] = [
                'kind'             => $route['kind'],
                'mode'             => $route['mode'],
                'origin_name'      => $route['origin_name'] ?? null,
                'destination_name' => $route['destination_name'] ?? null,
                'scheduled_at'     => $route['scheduled_at'],
                'flight'           => $route['flight'],
            ];
        }

        $type = $reservation['type'] ?? 'transfer';
        $voucher = [
            'type'             => $type,
            'code'             => $reservation['code'],
            'status'           => $reservation['status'] ?? 'active',
            'revision'         => $reservation['revision'],
            'holder_name'      => $reservation['holder_name'],
            'members'          => array_values($reservation['members']),
            'adults'           => $reservation['adults'],
            'children'         => $reservation['children'],
            'infants'          => $reservation['infants'],
            'public_notes'     => $reservation['public_notes'],
            'agency_name'      => $isAgency ? ($reservation['agency_name'] ?? null) : null,
            'agency_reference' => $isAgency ? ($reservation['agency_reference'] ?? null) : null,
        ];

        if ($type === 'transfer') {
            return [...$voucher, 'routes' => $routes];
        }

        $excursion = $reservation['excursion'];

        return [...$voucher, 'excursion' => [
            'excursion_name' => $excursion['excursion_name'],
            'service_date'   => $excursion['service_date'],
            'shift_name'     => $excursion['shift_name'],
            'shift_time'     => $excursion['shift_time'],
            'pickup'         => [
                'time'         => $excursion['pickup']['time'],
                'location'     => $excursion['pickup']['location'],
                'instructions' => $excursion['pickup']['instructions'],
                'pending'      => $excursion['pickup']['pending'],
            ],
        ]];
    }
}
