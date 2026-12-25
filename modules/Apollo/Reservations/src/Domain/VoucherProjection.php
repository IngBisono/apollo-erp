<?php

declare(strict_types=1);

namespace Apollo\Reservations\Domain;

/**
 * External voucher projection constructed exclusively via an explicit field allowlist.
 * Never exposes internal notes, pricing, rates, totals, collection terms, suppliers or internal IDs.
 * The holder's own contact details are printed for the holder.
 */
final class VoucherProjection
{
    /**
     * @param  array<string, mixed>  $reservation
     * @param  array{created_by_name: ?string, created_at: string, representative_name: ?string, zones: array<string, ?string>}  $context  Zones by "index.origin", "index.destination" or "pickup".
     * @param  array<string, string>  $company
     * @param  list<string>  $instructions
     * @return array<string, mixed>
     */
    public static function fromReservation(array $reservation, array $context, array $company, array $instructions): array
    {
        $isAgency = ($reservation['source'] ?? null) === 'agency';
        $zones = $context['zones'];
        $type = $reservation['type'] ?? 'transfer';
        $voucher = [
            'type'             => $type,
            'code'             => $reservation['code'],
            'status'           => $reservation['status'] ?? 'active',
            'revision'         => $reservation['revision'],
            'created_by_name'  => $context['created_by_name'],
            'created_at'       => $context['created_at'],
            'holder_name'      => $reservation['holder_name'],
            'holder_phone'     => $reservation['phone'],
            'holder_email'     => $reservation['email'],
            'language'         => $reservation['language'],
            'members'          => array_values($reservation['members']),
            'adults'           => $reservation['adults'],
            'children'         => $reservation['children'],
            'infants'          => $reservation['infants'],
            'public_notes'     => $reservation['public_notes'],
            'agency_name'      => $isAgency ? ($reservation['agency_name'] ?? null) : null,
            'agency_reference' => $isAgency ? ($reservation['agency_reference'] ?? null) : null,
            'company'          => $company,
            'instructions'     => $instructions,
        ];

        if ($type === 'transfer') {
            $header = RouteTravelers::effective([], $reservation);
            $routes = [];
            foreach ($reservation['routes'] ?? [] as $index => $route) {
                $travelers = RouteTravelers::effective($route, $reservation);
                $routes[] = [
                    'kind'                  => $route['kind'],
                    'mode'                  => $route['mode'],
                    'origin_name'           => $route['origin_name'] ?? null,
                    'origin_zone_name'      => $zones[$index.'.origin'] ?? null,
                    'destination_name'      => $route['destination_name'] ?? null,
                    'destination_zone_name' => $zones[$index.'.destination'] ?? null,
                    'scheduled_at'          => $route['scheduled_at'],
                    'flight'                => $route['flight'],
                    'flight_departure_at'   => $route['flight_departure_at'] ?? null,
                    // Only what differs from the header is printed on the route.
                    'lead_name'  => $travelers['lead_name'] === $header['lead_name'] ? null : $travelers['lead_name'],
                    'passengers' => self::passengers($travelers) === self::passengers($header) ? null : self::passengers($travelers),
                ];
            }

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
                'zone_name'    => $zones['pickup'] ?? null,
                'instructions' => $excursion['pickup']['instructions'],
                'pending'      => $excursion['pickup']['pending'],
            ],
            'seller' => [
                'representative_name' => $context['representative_name'],
                // Apollo does not record a ticket number yet: the business has not defined it.
                'ticket_number' => null,
            ],
        ]];
    }

    /**
     * @param  array{lead_name: string, adults: int, children: int, infants: int}  $travelers
     * @return array{adults: int, children: int, infants: int}
     */
    private static function passengers(array $travelers): array
    {
        return ['adults' => $travelers['adults'], 'children' => $travelers['children'], 'infants' => $travelers['infants']];
    }
}
