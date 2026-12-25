<?php

declare(strict_types=1);

namespace Apollo\Reservations\Infrastructure;

use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Reservations\Contracts\OperationalRouteDirectory;
use Apollo\Reservations\Domain\ExcursionPickup;
use Apollo\Reservations\Domain\ReservationText;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use stdClass;

final readonly class PostgresOperationalRouteDirectory implements OperationalRouteDirectory
{
    public function __construct(
        private ConnectionInterface $database,
        private CatalogDirectory $catalog,
    ) {}

    public function byBusinessDates(string $operator, ?string $branchId, array $businessDates): array
    {
        return $this->project($operator, $this->baseQuery($operator, $branchId)
            ->whereIn('route.business_date', $businessDates)
            ->whereNotNull('route.position')
            ->get()
            ->all());
    }

    public function byRouteIds(string $operator, ?string $branchId, array $routeIds): array
    {
        if ($routeIds === []) {
            return [];
        }

        $rows = $this->baseQuery($operator, $branchId)
            ->whereIn('route.id', $routeIds)
            ->get()
            ->all();

        return $this->project($operator, $rows);
    }

    public function excursionsByBusinessDate(string $operator, ?string $branchId, string $businessDate): array
    {
        $rows = $this->excursionBaseQuery($operator, $branchId)
            ->where('exc.service_date', $businessDate)
            ->get()
            ->all();

        return $this->projectExcursions($operator, $rows);
    }

    public function excursionsByReservationIds(string $operator, ?string $branchId, array $reservationIds): array
    {
        if ($reservationIds === []) {
            return [];
        }

        $rows = $this->excursionBaseQuery($operator, $branchId)
            ->whereIn('res.id', $reservationIds)
            ->get()
            ->all();

        return $this->projectExcursions($operator, $rows);
    }

    private function baseQuery(string $operator, ?string $branchId): Builder
    {
        $query = $this->database->table('apollo_reservation_routes as route')
            ->join('apollo_reservations as res', function ($join): void {
                $join->on('res.operator_id', '=', 'route.operator_id')
                    ->on('res.id', '=', 'route.reservation_id');
            })
            ->where('route.operator_id', $operator)
            ->select([
                'res.id as reservation_id',
                'route.id as route_id',
                'res.branch_id',
                'res.code',
                'res.holder_name',
                'res.language',
                'res.phone',
                'res.public_notes',
                'res.internal_notes',
                'route.origin_id',
                'route.destination_id',
                'route.scheduled_at',
                'route.business_date',
                'route.mode',
                'route.flight',
                'route.kind',
            ])
            ->selectRaw('COALESCE(route.lead_name, res.holder_name) AS lead_name,
                COALESCE(route.adults, res.adults) AS adults,
                COALESCE(route.children, res.children) AS children,
                COALESCE(route.infants, res.infants) AS infants');

        if ($branchId !== null) {
            $query->where('res.branch_id', $branchId);
        }

        return $query;
    }

    /**
     * @param  list<stdClass>  $rows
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
    private function project(string $operator, array $rows): array
    {
        if ($rows === []) {
            return [];
        }

        $placeIds = [];
        foreach ($rows as $row) {
            $placeIds[$row->origin_id] = true;
            $placeIds[$row->destination_id] = true;
        }
        $placeNames = $this->catalog->placeNames($operator, array_keys($placeIds));

        $result = [];
        foreach ($rows as $row) {
            $instant = new DateTimeImmutable((string) $row->scheduled_at);
            $result[(string) $row->route_id] = [
                'reservation_id'   => (string) $row->reservation_id,
                'route_id'         => (string) $row->route_id,
                'branch_id'        => $row->branch_id === null ? null : (string) $row->branch_id,
                'code'             => (string) $row->code,
                'holder_name'      => (string) $row->holder_name,
                'lead_name'        => (string) $row->lead_name,
                'kind'             => (string) $row->kind,
                'adults'           => (int) $row->adults,
                'children'         => (int) $row->children,
                'infants'          => (int) $row->infants,
                'language'         => $row->language === null ? null : (string) $row->language,
                'phone'            => $row->phone === null ? null : (string) $row->phone,
                'public_notes'     => $row->public_notes === null ? null : (string) $row->public_notes,
                'internal_notes'   => $row->internal_notes === null ? null : (string) $row->internal_notes,
                'origin_id'        => (string) $row->origin_id,
                'destination_id'   => (string) $row->destination_id,
                'origin_name'      => $placeNames[(string) $row->origin_id] ?? null,
                'destination_name' => $placeNames[(string) $row->destination_id] ?? null,
                'scheduled_at'     => ReservationText::formatBusinessInstant($instant),
                'sort_instant'     => $instant->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.u\Z'),
                'business_date'    => (string) $row->business_date,
                'mode'             => (string) $row->mode,
                'flight'           => $row->flight === null ? null : (string) $row->flight,
            ];
        }

        return $result;
    }

    private function excursionBaseQuery(string $operator, ?string $branchId): Builder
    {
        $query = $this->database->table('apollo_reservation_excursions as exc')
            ->join('apollo_reservations as res', function ($join): void {
                $join->on('res.operator_id', '=', 'exc.operator_id')
                    ->on('res.id', '=', 'exc.reservation_id');
            })
            ->where('exc.operator_id', $operator)
            ->select([
                'res.id as reservation_id',
                'res.branch_id',
                'res.code',
                'res.holder_name',
                'res.adults',
                'res.children',
                'res.infants',
                'res.language',
                'res.phone',
                'res.public_notes',
                'res.internal_notes',
                'exc.excursion_id',
                'exc.excursion_name',
                'exc.shift_id',
                'exc.shift_name',
                'exc.shift_time',
                'exc.service_date',
                'exc.lodging_id',
                'exc.pickup_time',
                'exc.pickup_location',
                'exc.pickup_instructions',
                'exc.details',
                'exc.rate_unit_name',
                'exc.rate_units',
            ]);

        if ($branchId !== null) {
            $query->where('res.branch_id', $branchId);
        }

        return $query;
    }

    /**
     * @param  list<stdClass>  $rows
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
    private function projectExcursions(string $operator, array $rows): array
    {
        if ($rows === []) {
            return [];
        }

        $lodgingIds = [];
        foreach ($rows as $row) {
            if ($row->lodging_id !== null) {
                $lodgingIds[(string) $row->lodging_id] = true;
            }
        }
        $placeNames = $lodgingIds === [] ? [] : $this->catalog->placeNames($operator, array_keys($lodgingIds));
        $timezone = new DateTimeZone(ReservationText::BUSINESS_TIMEZONE);

        $result = [];
        foreach ($rows as $row) {
            $shiftTime = substr((string) $row->shift_time, 0, 5);
            $pickupTime = $row->pickup_time === null ? null : substr((string) $row->pickup_time, 0, 5);
            $pickupLocation = $row->pickup_location === null ? null : (string) $row->pickup_location;
            $effectiveTime = $pickupTime ?? $shiftTime;
            $instant = new DateTimeImmutable((string) $row->service_date.' '.$effectiveTime.':00', $timezone);
            $lodgingId = $row->lodging_id === null ? null : (string) $row->lodging_id;

            $result[(string) $row->reservation_id] = [
                'reservation_id'      => (string) $row->reservation_id,
                'branch_id'           => $row->branch_id === null ? null : (string) $row->branch_id,
                'code'                => (string) $row->code,
                'holder_name'         => (string) $row->holder_name,
                'adults'              => (int) $row->adults,
                'children'            => (int) $row->children,
                'infants'             => (int) $row->infants,
                'language'            => $row->language === null ? null : (string) $row->language,
                'phone'               => $row->phone === null ? null : (string) $row->phone,
                'public_notes'        => $row->public_notes === null ? null : (string) $row->public_notes,
                'internal_notes'      => $row->internal_notes === null ? null : (string) $row->internal_notes,
                'excursion_id'        => (string) $row->excursion_id,
                'excursion_name'      => (string) $row->excursion_name,
                'shift_id'            => (string) $row->shift_id,
                'shift_name'          => (string) $row->shift_name,
                'shift_time'          => $shiftTime,
                'service_date'        => (string) $row->service_date,
                'lodging_id'          => $lodgingId,
                'lodging_name'        => $lodgingId === null ? null : ($placeNames[$lodgingId] ?? null),
                'pickup_time'         => $pickupTime,
                'pickup_location'     => $pickupLocation,
                'pickup_instructions' => $row->pickup_instructions === null ? null : (string) $row->pickup_instructions,
                'pickup_pending'      => ExcursionPickup::isPending($pickupTime, $pickupLocation),
                'details'             => $row->details === null ? null : (string) $row->details,
                'units'               => $row->rate_units === null ? null : ['name' => (string) $row->rate_unit_name, 'count' => (int) $row->rate_units],
                'scheduled_at'        => ReservationText::formatBusinessInstant($instant),
                'sort_instant'        => $instant->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.u\Z'),
                'business_date'       => (string) $row->service_date,
            ];
        }

        return $result;
    }
}
