<?php

declare(strict_types=1);

namespace Apollo\Reservations\Infrastructure;

use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Reservations\Contracts\OperationalRouteDirectory;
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

    public function byBusinessDate(string $operator, ?string $branchId, string $businessDate, ?string $mode = null): array
    {
        $query = $this->baseQuery($operator, $branchId)
            ->where('route.business_date', $businessDate)
            ->whereNotNull('route.position');
        if ($mode !== null) {
            $query->where('route.mode', $mode);
        }

        return $this->project($operator, $query->get()->all());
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
}
