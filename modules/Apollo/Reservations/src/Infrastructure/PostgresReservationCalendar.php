<?php

declare(strict_types=1);

namespace Apollo\Reservations\Infrastructure;

use Apollo\Reservations\Application\ReservationCalendarStore;
use Apollo\Reservations\Application\Reservations;
use Apollo\Reservations\Domain\CalendarRange;
use Apollo\Reservations\Domain\ExcursionPickup;
use Apollo\Reservations\Domain\ReservationStatus;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\Query\Expression;
use stdClass;

final readonly class PostgresReservationCalendar implements ReservationCalendarStore
{
    public function __construct(private ConnectionInterface $database) {}

    public function summary(string $operator, ?string $branchId, CalendarRange $range): array
    {
        $rows = $this->database->table($this->services($operator, $branchId, $range->from, $range->to, false), 'service')
            ->selectRaw("service_date,
                count(*) FILTER (WHERE status = 'active' AND type = 'transfer') AS transfers,
                count(*) FILTER (WHERE status = 'active' AND type = 'excursion') AS excursions,
                count(*) FILTER (WHERE status = 'suspended') AS suspended")
            ->groupBy('service_date')
            ->get();

        $counts = [];
        foreach ($rows as $row) {
            $counts[(string) $row->service_date] = [
                'transfers'  => (int) $row->transfers,
                'excursions' => (int) $row->excursions,
                'suspended'  => (int) $row->suspended,
            ];
        }

        return $counts;
    }

    public function day(string $operator, ?string $branchId, string $date, bool $includeCancelled, int $page): array
    {
        $rows = $this->database->table($this->services($operator, $branchId, $date, $date, $includeCancelled), 'service')
            ->select('*')
            ->selectRaw("to_char(service_time, 'HH24:MI') AS time")
            ->orderBy('service_time')
            ->orderBy('code')
            ->orderBy('route_id')
            ->offset(($page - 1) * Reservations::PAGE_SIZE)
            ->limit(Reservations::PAGE_SIZE + 1)
            ->get();

        return [
            'data'     => $rows->take(Reservations::PAGE_SIZE)->map($this->project(...))->values()->all(),
            'page'     => $page,
            'has_more' => $page < Reservations::MAX_PAGE && $rows->count() > Reservations::PAGE_SIZE,
        ];
    }

    /**
     * Every service the calendar shows, one row per service and date; counts and day entries both read from here.
     *
     * Provisional rule for multi-date transfers: each current route appears on its own date. Changing that rule
     * means changing the two transfer queries below.
     *
     * Active reservations use their current schedule. The others keep the schedule they had when they stopped
     * being active, so editing a suspended reservation does not move it.
     */
    private function services(string $operator, ?string $branchId, string $from, string $to, bool $includeCancelled): Builder
    {
        $inactive = $includeCancelled ? [ReservationStatus::Suspended, ReservationStatus::Cancelled] : [ReservationStatus::Suspended];

        $transfers = $this->reservations($operator, $branchId, 'transfer', [ReservationStatus::Active])
            ->join('apollo_reservation_routes as route', function ($join): void {
                $join->on('route.operator_id', '=', 'res.operator_id')->on('route.reservation_id', '=', 'res.id');
            })
            ->whereNotNull('route.position')
            ->whereBetween('route.business_date', [$from, $to])
            ->selectRaw("route.business_date AS service_date,
                (route.scheduled_at AT TIME ZONE 'America/Santo_Domingo')::time AS service_time,
                route.rate_status, route.id AS route_id, route.lead_name, route.kind, route.mode, route.origin_id, route.destination_id,
                NULL AS excursion_name, NULL AS shift_name, NULL::time AS pickup_time, NULL AS pickup_location");

        $excursions = $this->reservations($operator, $branchId, 'excursion', [ReservationStatus::Active])
            ->join('apollo_reservation_excursions as exc', function ($join): void {
                $join->on('exc.operator_id', '=', 'res.operator_id')->on('exc.reservation_id', '=', 'res.id');
            })
            ->whereBetween('exc.service_date', [$from, $to])
            ->selectRaw('exc.service_date, exc.shift_time, exc.rate_status, NULL::uuid, NULL, NULL, NULL, NULL::uuid, NULL::uuid,
                exc.excursion_name, exc.shift_name, exc.pickup_time, exc.pickup_location');

        $inactiveTransfers = $this->withLastActiveSchedule($this->reservations($operator, $branchId, 'transfer', $inactive))
            ->crossJoin(new Expression("LATERAL jsonb_array_elements(departure.after->'routes') AS snapshot(route)"))
            // The rate status is the current one; route rows are retained even after leaving the reservation.
            ->join('apollo_reservation_routes as route', function ($join): void {
                $join->on('route.operator_id', '=', 'res.operator_id')
                    ->whereRaw("route.id = (snapshot.route->>'id')::uuid");
            })
            ->whereRaw("(snapshot.route->>'business_date')::date BETWEEN ? AND ?", [$from, $to])
            ->selectRaw("(snapshot.route->>'business_date')::date,
                ((snapshot.route->>'scheduled_at')::timestamptz AT TIME ZONE 'America/Santo_Domingo')::time,
                route.rate_status, route.id, snapshot.route->>'lead_name', snapshot.route->>'kind', snapshot.route->>'mode',
                (snapshot.route->>'origin_id')::uuid, (snapshot.route->>'destination_id')::uuid,
                NULL, NULL, NULL::time, NULL");

        $inactiveExcursions = $this->withLastActiveSchedule($this->reservations($operator, $branchId, 'excursion', $inactive))
            ->join('apollo_reservation_excursions as exc', function ($join): void {
                $join->on('exc.operator_id', '=', 'res.operator_id')->on('exc.reservation_id', '=', 'res.id');
            })
            ->whereRaw("(departure.after->'excursion'->>'service_date')::date BETWEEN ? AND ?", [$from, $to])
            ->selectRaw("(departure.after->'excursion'->>'service_date')::date, (departure.after->'excursion'->>'shift_time')::time,
                exc.rate_status, NULL::uuid, NULL, NULL, NULL, NULL::uuid, NULL::uuid,
                departure.after->'excursion'->>'excursion_name', departure.after->'excursion'->>'shift_name',
                (departure.after->'excursion'->'pickup'->>'time')::time, departure.after->'excursion'->'pickup'->>'location'");

        return $transfers->unionAll($excursions)->unionAll($inactiveTransfers)->unionAll($inactiveExcursions);
    }

    /** @param list<ReservationStatus> $statuses */
    private function reservations(string $operator, ?string $branchId, string $type, array $statuses): Builder
    {
        $query = $this->database->table('apollo_reservations as res')
            ->where('res.operator_id', $operator)
            ->where('res.type', $type)
            ->whereIn('res.status', array_column($statuses, 'value'))
            ->select(['res.id as reservation_id', 'res.code', 'res.holder_name', 'res.type', 'res.status']);
        if ($branchId !== null) {
            $query->where('res.branch_id', $branchId);
        }

        return $query;
    }

    /** Joins the revision that took each reservation out of the active status. */
    private function withLastActiveSchedule(Builder $reservations): Builder
    {
        return $reservations->joinLateral(
            $this->database->table('apollo_reservation_changes as change')
                ->whereColumn('change.operator_id', 'res.operator_id')
                ->whereColumn('change.entity_id', 'res.id')
                ->whereRaw("COALESCE(change.before->>'status', 'active') = 'active' AND change.after->>'status' <> 'active'")
                ->orderByDesc('change.revision')
                ->limit(1)
                ->select('change.after'),
            'departure',
        );
    }

    /** @return array<string, mixed> */
    private function project(stdClass $row): array
    {
        $service = [
            'reservation_id' => $row->reservation_id,
            'code'           => $row->code,
            'type'           => $row->type,
            'status'         => $row->status,
            'holder_name'    => $row->holder_name,
            'time'           => $row->time,
            'rate_status'    => $row->rate_status,
        ];
        if ($row->type === 'excursion') {
            return [
                ...$service,
                'excursion_name' => $row->excursion_name,
                'shift_name'     => $row->shift_name,
                'pickup'         => [
                    'time'     => $row->pickup_time === null ? null : substr($row->pickup_time, 0, 5),
                    'location' => $row->pickup_location,
                    'pending'  => ExcursionPickup::isPending($row->pickup_time, $row->pickup_location),
                ],
            ];
        }

        return [
            ...$service,
            'route_id'       => $row->route_id,
            'lead_name'      => $row->lead_name,
            'kind'           => $row->kind,
            'mode'           => $row->mode,
            'origin_id'      => $row->origin_id,
            'destination_id' => $row->destination_id,
        ];
    }
}
