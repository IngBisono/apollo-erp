<?php

declare(strict_types=1);

namespace Apollo\Reservations\Infrastructure;

use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Parties\Contracts\AgencyDirectory;
use Apollo\Reservations\Contracts\BillableServices;
use Apollo\Reservations\Contracts\OperationalStatusDirectory;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use RuntimeException;
use stdClass;

/** @phpstan-import-type BillableService from BillableServices */
final readonly class PostgresBillableServices implements BillableServices
{
    private const UNNAMED_PLACE = 'Lugar sin nombre';

    public function __construct(
        private ConnectionInterface $database,
        private CatalogDirectory $catalog,
        private AgencyDirectory $agencies,
        private OperationalStatusDirectory $operations,
    ) {}

    public function inPeriod(string $operator, ?string $branchId, string $from, string $to, ?string $agencyId): array
    {
        $ofAgency = static fn (Builder $query): Builder => $query->when($agencyId !== null, static fn (Builder $query): Builder => $query->where('res.agency_id', $agencyId));

        return $this->present($operator,
            $ofAgency($this->routes($operator, $branchId))->whereNotNull('route.position')->whereBetween('route.business_date', [$from, $to])->get()->all(),
            $ofAgency($this->excursions($operator, $branchId))->whereBetween('exc.service_date', [$from, $to])->get()->all());
    }

    public function byIds(string $operator, ?string $branchId, array $serviceIds): array
    {
        $ids = self::literal($serviceIds);

        return $serviceIds === [] ? [] : $this->present($operator,
            $this->routes($operator, $branchId)->whereRaw('route.id = ANY(?::uuid[])', [$ids])->get()->all(),
            $this->excursions($operator, $branchId)->whereRaw('exc.reservation_id = ANY(?::uuid[])', [$ids])->get()->all());
    }

    public function customer(string $operator, ?string $branchId, string $reservationId): ?array
    {
        $row = $this->owned($operator, $branchId)->where('id', $reservationId)->first(['agency_id', 'code', 'holder_name']);

        return $row === null ? null : ['agency_id' => $row->agency_id, 'reservation_code' => $row->code, 'holder_name' => $row->holder_name];
    }

    public function directSale(string $operator, ?string $branchId, string $code): ?array
    {
        return $this->findByCode($operator, $branchId, $code, directOnly: true);
    }

    public function reservation(string $operator, ?string $branchId, string $code): ?array
    {
        return $this->findByCode($operator, $branchId, $code, directOnly: false);
    }

    /** @return ?array{reservation_id: string, reservation_code: string, holder_name: string, branch_id: ?string} */
    private function findByCode(string $operator, ?string $branchId, string $code, bool $directOnly): ?array
    {
        $row = $this->owned($operator, $branchId)
            ->where('code', $code)
            ->when($directOnly, static fn (Builder $query): Builder => $query->whereNull('agency_id'))
            ->first(['id', 'code', 'holder_name', 'branch_id']);

        return $row === null ? null : ['reservation_id' => $row->id, 'reservation_code' => $row->code, 'holder_name' => $row->holder_name, 'branch_id' => $row->branch_id];
    }

    private function owned(string $operator, ?string $branchId): Builder
    {
        return $this->database->table('apollo_reservations')->where('operator_id', $operator)
            ->when($branchId !== null, static fn (Builder $query): Builder => $query->where('branch_id', $branchId));
    }

    public function hold(string $operator, array $reservationIds): void
    {
        if ($this->database->transactionLevel() === 0) {
            throw new RuntimeException('Holding reservations needs a transaction.');
        }
        // One order for every caller, so two of them never wait for each other.
        $this->database->select('SELECT id FROM apollo_reservations WHERE operator_id = ? AND id = ANY(?::uuid[]) ORDER BY id FOR SHARE',
            [$operator, self::literal($reservationIds)]);
    }

    public function changedSince(string $operator, array $revisions): array
    {
        return array_column($this->database->select('SELECT res.id FROM unnest(?::uuid[], ?::integer[]) AS known (id, revision)
            JOIN apollo_reservations res ON res.operator_id = ? AND res.id = known.id AND res.revision > known.revision',
            [self::literal(array_keys($revisions)), self::literal(array_values($revisions)), $operator]), 'id');
    }

    private function routes(string $operator, ?string $branchId): Builder
    {
        return $this->reservations('apollo_reservation_routes as route', 'route', $operator, $branchId)
            ->addSelect(['route.id as service_id', 'route.origin_id', 'route.destination_id', 'route.rate_charge_unit', 'route.rate_currency', 'route.total_amount'])
            ->selectRaw('route.business_date AS service_date, route.position IS NULL AS removed, 1 AS units,
                COALESCE(route.adults, res.adults) + COALESCE(route.children, res.children) + COALESCE(route.infants, res.infants) AS passengers');
    }

    private function excursions(string $operator, ?string $branchId): Builder
    {
        return $this->reservations('apollo_reservation_excursions as exc', 'exc', $operator, $branchId)
            ->addSelect(['res.id as service_id', 'exc.excursion_name', 'exc.shift_name', 'exc.service_date', 'exc.rate_charge_unit', 'exc.rate_currency', 'exc.total_amount'])
            ->selectRaw('false AS removed, COALESCE(exc.rate_units, 1) AS units, res.adults + res.children + res.infants AS passengers');
    }

    private function reservations(string $table, string $alias, string $operator, ?string $branchId): Builder
    {
        return $this->database->table($table)
            ->join('apollo_reservations as res', function ($join) use ($alias): void {
                $join->on('res.operator_id', '=', $alias.'.operator_id')->on('res.id', '=', $alias.'.reservation_id');
            })
            ->where('res.operator_id', $operator)
            ->when($branchId !== null, static fn (Builder $query): Builder => $query->where('res.branch_id', $branchId))
            ->select(['res.id as reservation_id', 'res.type', 'res.revision', 'res.code', 'res.branch_id', 'res.agency_id', 'res.agency_reference',
                'res.holder_name', 'res.status']);
    }

    /**
     * @param  array<stdClass>  $routes
     * @param  array<stdClass>  $excursions
     * @return list<BillableService>
     */
    private function present(string $operator, array $routes, array $excursions): array
    {
        $rows = [...$routes, ...$excursions];
        if ($rows === []) {
            return [];
        }
        $places = $this->catalog->placeNames($operator, array_values(array_unique([...array_column($routes, 'origin_id'), ...array_column($routes, 'destination_id')])));
        $agencies = $this->agencies->agencyNames($operator, array_values(array_unique(array_filter(array_column($rows, 'agency_id')))));
        $missions = [
            ...$this->operations->byRouteIds($operator, array_column($routes, 'service_id')),
            ...$this->operations->byExcursionReservationIds($operator, array_column($excursions, 'service_id')),
        ];
        $services = array_map(static fn (stdClass $row): array => [
            'service_id'           => $row->service_id,
            'type'                 => $row->type,
            'reservation_id'       => $row->reservation_id,
            'reservation_revision' => (int) $row->revision,
            'reservation_code'     => $row->code,
            'branch_id'            => $row->branch_id,
            'agency_id'            => $row->agency_id,
            'agency_name'          => $agencies[$row->agency_id] ?? null,
            'agency_reference'     => $row->agency_reference,
            'holder_name'          => $row->holder_name,
            'service_date'         => $row->service_date,
            'description'          => $row->type === 'transfer'
                ? 'Traslado: '.($places[$row->origin_id] ?? self::UNNAMED_PLACE).' → '.($places[$row->destination_id] ?? self::UNNAMED_PLACE)
                : 'Excursión: '.$row->excursion_name.' ('.$row->shift_name.')',
            'charge_unit' => $row->rate_charge_unit,
            'quantity'    => match ($row->rate_charge_unit) {
                null     => null,
                'person' => (int) $row->passengers,
                default  => (int) $row->units,
            },
            'currency' => $row->rate_currency,
            'amount'   => $row->total_amount,
            'status'   => $row->status,
            'removed'  => (bool) $row->removed,
            'no_show'  => ($missions[$row->service_id]['execution_status'] ?? null) === 'no_show',
        ], $rows);
        usort($services, static fn (array $one, array $other): int => [$one['service_date'], $one['reservation_code'], $one['service_id']]
            <=> [$other['service_date'], $other['reservation_code'], $other['service_id']]);

        return $services;
    }

    /** One array binding stays under PostgreSQL's parameter limit whatever the volume. */
    private static function literal(array $values): string
    {
        return '{'.implode(',', $values).'}';
    }
}
