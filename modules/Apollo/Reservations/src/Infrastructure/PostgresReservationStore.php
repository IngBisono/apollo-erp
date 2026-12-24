<?php

declare(strict_types=1);

namespace Apollo\Reservations\Infrastructure;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Reservations\Application\ReservationCommand;
use Apollo\Reservations\Application\ReservationConflict;
use Apollo\Reservations\Application\Reservations;
use Apollo\Reservations\Application\ReservationStatusCommand;
use Apollo\Reservations\Application\ReservationStore;
use Apollo\Reservations\Domain\ExcursionPickup;
use Apollo\Reservations\Domain\ReservationText;
use Apollo\Reservations\Domain\RouteTravelers;
use Apollo\Reservations\Domain\SearchCriterion;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\PostgresConnection;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\QueryException;
use Illuminate\Support\Str;
use RuntimeException;
use stdClass;

final readonly class PostgresReservationStore implements ReservationStore
{
    private const EXCURSION_RATE_FIELDS = ['id', 'revision', 'charge_unit', 'currency', 'amount', 'child_amount', 'infant_amount',
        'max_passengers', 'unit_name', 'unit_capacity', 'units'];

    public function __construct(private ConnectionInterface $database) {}

    public function atomic(string $operator, string $operationId, callable $work): array
    {
        if (! $this->database instanceof PostgresConnection) {
            throw new RuntimeException('Reservations require PostgreSQL.');
        }

        return $this->database->transaction(function () use ($operator, $operationId, $work): array {
            $this->database->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['apollo.reservations.'.$operator.'.'.$operationId]);

            return $work();
        }, 3);
    }

    public function previous(string $operator, string $operationId): ?array
    {
        $row = $this->changes($operator)->where('operation_id', $operationId)->first();

        if ($row === null) {
            return null;
        }
        $snapshot = json_decode($row->after, true, flags: JSON_THROW_ON_ERROR);

        return [
            ...$this->event($row),
            'legacy_route_id'     => isset($snapshot['routes'][0]['classification']) ? $snapshot['routes'][0]['id'] : null,
            'fingerprint'         => $row->fingerprint,
            'actor_membership_id' => $row->actor_membership_id,
        ];
    }

    public function find(string $operator, ?string $branchId, string $id): ?array
    {
        $query = $this->reservations($operator)->where('id', $id);
        if ($branchId !== null) {
            $query->where('branch_id', $branchId);
        }
        $row = $query->first();
        if ($row === null) {
            return null;
        }

        return $this->hydrateMany($operator, [$row])[0];
    }

    public function list(string $operator, ?string $branchId, array $filters, int $page, ?array $search = null): array
    {
        $query = $this->database->table('apollo_reservations as res')
            ->leftJoin('apollo_reservation_routes as route', function ($join): void {
                $join->on('route.operator_id', '=', 'res.operator_id')
                    ->on('route.reservation_id', '=', 'res.id')
                    ->where('route.position', '=', 1);
            })
            ->leftJoin('apollo_reservation_excursions as exc', function ($join): void {
                $join->on('exc.operator_id', '=', 'res.operator_id')
                    ->on('exc.reservation_id', '=', 'res.id');
            })
            ->where('res.operator_id', $operator)
            ->select('res.*');

        if ($branchId !== null) {
            $query->where('res.branch_id', $branchId);
        }
        if (isset($filters['type'])) {
            $query->where('res.type', $filters['type']);
        }
        if (isset($filters['status'])) {
            $query->where('res.status', $filters['status']);
        }
        if (isset($filters['date_from'])) {
            $query->whereRaw('COALESCE(route.business_date, exc.service_date) >= ?', [$filters['date_from']]);
        }
        if (isset($filters['date_to'])) {
            $query->whereRaw('COALESCE(route.business_date, exc.service_date) <= ?', [$filters['date_to']]);
        }
        if (isset($filters['code'])) {
            $query->where('res.code', $filters['code']);
        }
        if (isset($filters['holder'])) {
            $query->whereRaw('strpos(res.normalized_holder_name, apollo_reservations_normalize(?)) > 0', [$filters['holder']]);
        }
        if (isset($filters['agency_id'])) {
            $query->where('res.agency_id', $filters['agency_id']);
        }
        if (isset($filters['mode'])) {
            $query->where('route.mode', $filters['mode']);
        }
        if (isset($filters['rate_status'])) {
            $query->whereRaw('COALESCE(route.rate_status, exc.rate_status) = ?', [$filters['rate_status']]);
        }

        if ($search !== null) {
            $this->applySearch($query, $search);
        }

        $rows = $query->orderByRaw("COALESCE(route.scheduled_at, (exc.service_date + exc.shift_time) AT TIME ZONE 'America/Santo_Domingo')")
            ->orderBy('res.id')
            ->offset(($page - 1) * Reservations::PAGE_SIZE)
            ->limit(Reservations::PAGE_SIZE + 1)
            ->get();

        $visible = $rows->take(Reservations::PAGE_SIZE)->all();

        return [
            'data'     => $this->hydrateMany($operator, $visible),
            'page'     => $page,
            'has_more' => $page < Reservations::MAX_PAGE && $rows->count() > Reservations::PAGE_SIZE,
        ];
    }

    public function representativeIds(string $operator, ?string $branchId): array
    {
        $query = $this->reservations($operator)->whereNotNull('representative_user_id');
        if ($branchId !== null) {
            $query->where('branch_id', $branchId);
        }

        return $query->distinct()->pluck('representative_user_id')->map(static fn ($id): int => (int) $id)->all();
    }

    /** @param array{criterion: SearchCriterion, text?: string, origin_ids?: list<string>, destination_ids?: list<string>, agency_ids?: list<string>, contact_ids?: list<string>, representative_ids?: list<int>} $search */
    private function applySearch(Builder $query, array $search): void
    {
        // strpos compares literally, so % and _ in the text are not wildcards.
        $contains = static fn (string $column): string => "strpos($column, apollo_reservations_normalize(?)) > 0";
        // One array binding keeps broad name matches under PostgreSQL's parameter limit.
        $array = static fn (array $ids): string => '{'.implode(',', $ids).'}';

        match ($search['criterion']) {
            SearchCriterion::Code            => $query->whereRaw($contains('lower(res.code)'), [$search['text'] ?? '']),
            SearchCriterion::Holder          => $query->whereRaw($contains('res.normalized_holder_name'), [$search['text'] ?? '']),
            SearchCriterion::AgencyReference => $query->whereRaw($contains('apollo_reservations_normalize(res.agency_reference)'), [$search['text'] ?? '']),
            SearchCriterion::Agency          => $query->whereRaw('res.agency_id = ANY(?::uuid[])', [$array($search['agency_ids'] ?? [])]),
            SearchCriterion::SalesContact    => $query->whereRaw('(res.contact_id = ANY(?::uuid[]) OR res.representative_user_id = ANY(?::bigint[]))', [
                $array($search['contact_ids'] ?? []), $array($search['representative_ids'] ?? []),
            ]),
            // Both places must belong to the same current route.
            SearchCriterion::Origin, SearchCriterion::Destination, SearchCriterion::OriginDestination => $query->whereExists(
                function (Builder $routes) use ($search, $array): void {
                    $routes->from('apollo_reservation_routes as leg')
                        ->whereColumn('leg.operator_id', 'res.operator_id')
                        ->whereColumn('leg.reservation_id', 'res.id')
                        ->whereNotNull('leg.position');
                    foreach (['origin', 'destination'] as $end) {
                        if (isset($search[$end.'_ids'])) {
                            $routes->whereRaw('leg.'.$end.'_id = ANY(?::uuid[])', [$array($search[$end.'_ids'])]);
                        }
                    }
                },
            ),
        };
    }

    public function save(AuthorizedActor $actor, ReservationCommand $command, array $resolved, ?array $before, ?array $excursion = null): array
    {
        $operator = $actor->operatorId;
        $header = $command->header;
        $revision = $command->expectedRevision + 1;

        $headerValues = [
            'holder_name'            => $header->holderName,
            'email'                  => $header->email,
            'phone'                  => $header->phone,
            'adults'                 => $header->adults,
            'children'               => $header->children,
            'infants'                => $header->infants,
            'language'               => $header->language,
            'public_notes'           => $header->publicNotes,
            'internal_notes'         => $header->internalNotes,
            'source'                 => $header->source,
            'agency_id'              => $header->agencyId,
            'contact_id'             => $header->contactId,
            'agency_reference'       => $header->agencyReference,
            'representative_user_id' => $header->representativeUserId,
            'revision'               => $revision,
            ...($command->reactivate ? ['status' => 'active', 'status_reason' => null] : []),
        ];

        $branchId = $before === null ? $actor->branchId : $before['branch_id'];
        $code = $before === null ? $this->nextCode($operator) : $before['code'];

        try {
            if ($command->expectedRevision === 0) {
                $this->database->table('apollo_reservations')->insert([
                    ...$headerValues,
                    'operator_id' => $operator,
                    'id'          => $command->id,
                    'branch_id'   => $branchId,
                    'code'        => $code,
                    'type'        => $command->type(),
                ]);
            } elseif ($this->reservations($operator)->where('id', $command->id)
                ->where('revision', $command->expectedRevision)
                ->update($headerValues) !== 1) {
                throw new ReservationConflict;
            }
        } catch (QueryException $error) {
            if ($error->getCode() === '23505') {
                throw new ReservationConflict;
            }
            throw $error;
        }

        if ($before !== null) {
            $this->database->table('apollo_reservation_members')
                ->where('operator_id', $operator)
                ->where('reservation_id', $command->id)
                ->delete();
        }
        if ($header->members !== []) {
            $memberRows = [];
            foreach ($header->members as $index => $name) {
                $memberRows[] = [
                    'operator_id'    => $operator,
                    'reservation_id' => $command->id,
                    'position'       => $index + 1,
                    'name'           => $name,
                ];
            }
            $this->database->table('apollo_reservation_members')->insert($memberRows);
        }

        if ($excursion !== null) {
            $this->saveExcursion($operator, $command->id, $excursion);
        }
        $routes = $this->database->table('apollo_reservation_routes')
            ->where('operator_id', $operator)
            ->where('reservation_id', $command->id);
        if ($before !== null && $excursion === null) {
            // A null position retires omitted routes and frees the unique positions for reordering.
            (clone $routes)->whereNotNull('position')->update(['position' => null]);
        }
        foreach ($command->routes as $index => $route) {
            ['kind' => $kind, 'rate' => $rate] = $resolved[$index];
            $routeValues = [
                'origin_id'      => $route->originId,
                'destination_id' => $route->destinationId,
                'kind'           => $kind->value,
                ...$route->overrides(),
                'mode'                => $route->mode,
                'scheduled_at'        => $route->scheduledAt->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.uP'),
                'business_date'       => $route->businessDate,
                'flight'              => $route->flight,
                'zone_id'             => $rate->zoneId,
                'rate_status'         => $rate->rateStatus,
                'rate_id'             => $rate->rate['id'] ?? null,
                'rate_revision'       => $rate->rate['revision'] ?? null,
                'rate_amount'         => $rate->rate['amount'] ?? null,
                'rate_child_amount'   => $rate->rate['child_amount'] ?? null,
                'rate_infant_amount'  => $rate->rate['infant_amount'] ?? null,
                'rate_charge_unit'    => $rate->rate['charge_unit'] ?? null,
                'rate_currency'       => $rate->rate['currency'] ?? null,
                'rate_vehicle'        => $rate->rate['vehicle'] ?? null,
                'rate_max_passengers' => $rate->rate['max_passengers'] ?? null,
                'total_amount'        => $rate->total,
                'total_status'        => $rate->totalStatus,
            ];

            $routeValues['position'] = $index + 1;
            if ($route->id === null) {
                $this->database->table('apollo_reservation_routes')->insert([
                    ...$routeValues,
                    'operator_id'    => $operator,
                    'id'             => (string) Str::uuid(),
                    'reservation_id' => $command->id,
                ]);
            } elseif ((clone $routes)->where('id', $route->id)->update($routeValues) !== 1) {
                throw new ReservationConflict;
            }
        }

        $after = $this->find($operator, $branchId, $command->id) ?? throw new ReservationConflict;

        $this->recordChange(
            $actor,
            $command->operationId,
            $command->fingerprint(),
            $before,
            $after,
            $command->restore?->sourceRevision,
            $command->restore?->reason,
        );

        return $after;
    }

    public function saveStatus(AuthorizedActor $actor, ReservationStatusCommand $command, array $before): array
    {
        $operator = $actor->operatorId;
        if ($this->reservations($operator)->where('id', $command->id)->where('revision', $command->expectedRevision)->update([
            'status'        => $command->target->value,
            'status_reason' => $command->reason,
            'revision'      => $command->expectedRevision + 1,
        ]) !== 1) {
            throw new ReservationConflict;
        }
        $after = $this->find($operator, $before['branch_id'], $command->id) ?? throw new ReservationConflict;
        $this->recordChange($actor, $command->operationId, $command->fingerprint(), $before, $after);

        return $after;
    }

    public function lastSuspension(string $operator, string $id): ?array
    {
        $row = $this->changes($operator)->where('entity_id', $id)
            ->whereRaw("after->>'status' = 'suspended' AND COALESCE(before->>'status', 'active') = 'active'")
            ->orderByDesc('revision')->first();

        return $row === null ? null : $this->event($row)['after'];
    }

    public function revisionSnapshot(string $operator, string $id, int $revision): ?array
    {
        $row = $this->changes($operator)->where('entity_id', $id)->where('revision', $revision)->first();

        return $row === null ? null : $this->event($row)['after'];
    }

    public function history(string $operator, string $id, int $page): array
    {
        $rows = $this->changes($operator)->where('entity_id', $id)->orderByDesc('revision')
            ->offset(($page - 1) * Reservations::PAGE_SIZE)->limit(Reservations::PAGE_SIZE + 1)->get();

        return [
            'data'     => $rows->take(Reservations::PAGE_SIZE)->map($this->event(...))->all(),
            'page'     => $page,
            'has_more' => $page < Reservations::MAX_PAGE && $rows->count() > Reservations::PAGE_SIZE,
        ];
    }

    /** @param array<string, mixed> $excursion */
    private function saveExcursion(string $operator, string $id, array $excursion): void
    {
        $pickup = $excursion['pickup'];
        $rate = $excursion['rate'];
        $excursion['rate_lines'] = $rate === null ? null : json_encode($excursion['lines'], JSON_THROW_ON_ERROR);
        $excursion['total_amount'] = $excursion['total'];
        unset($excursion['pickup'], $excursion['rate'], $excursion['lines'], $excursion['total']);
        foreach (self::EXCURSION_RATE_FIELDS as $field) {
            $excursion['rate_'.$field] = $rate[$field] ?? null;
        }
        foreach (['time', 'location', 'instructions', 'configuration_id', 'configuration_revision', 'configured_time',
            'configured_location', 'time_overridden', 'location_overridden'] as $field) {
            $excursion['pickup_'.$field] = $pickup[$field];
        }
        $this->database->table('apollo_reservation_excursions')->upsert([
            ...$excursion,
            'operator_id'    => $operator,
            'reservation_id' => $id,
        ], ['operator_id', 'reservation_id'], array_keys($excursion));
    }

    /** @param array<string, mixed>|null $before @param array<string, mixed> $after */
    private function recordChange(
        AuthorizedActor $actor,
        string $operationId,
        string $fingerprint,
        ?array $before,
        array $after,
        ?int $restoredFromRevision = null,
        ?string $reason = null,
    ): void {
        $this->changes($actor->operatorId)->insert([
            'operator_id'            => $actor->operatorId,
            'operation_id'           => $operationId,
            'entity_id'              => $after['id'],
            'actor_user_id'          => $actor->userId,
            'actor_membership_id'    => $actor->membershipId,
            'fingerprint'            => $fingerprint,
            'before'                 => $before === null ? null : json_encode($before, JSON_THROW_ON_ERROR),
            'after'                  => json_encode($after, JSON_THROW_ON_ERROR),
            'restored_from_revision' => $restoredFromRevision,
            'reason'                 => $reason,
            'occurred_at'            => gmdate('c'),
        ]);
    }

    private function nextCode(string $operator): string
    {
        $row = $this->database->selectOne(
            'INSERT INTO apollo_reservation_sequences (operator_id, last_number) VALUES (?, 1)
             ON CONFLICT (operator_id) DO UPDATE SET last_number = apollo_reservation_sequences.last_number + 1
             RETURNING last_number',
            [$operator],
        );

        return 'R-'.str_pad((string) $row->last_number, 6, '0', STR_PAD_LEFT);
    }

    /** @param list<stdClass> $rows @return list<array<string, mixed>> */
    private function hydrateMany(string $operator, array $rows): array
    {
        if ($rows === []) {
            return [];
        }

        $ids = array_map(static fn (stdClass $row): string => $row->id, $rows);
        $memberRows = $this->database->table('apollo_reservation_members')
            ->where('operator_id', $operator)
            ->whereIn('reservation_id', $ids)
            ->orderBy('position')
            ->get();
        $membersByReservation = [];
        foreach ($memberRows as $member) {
            $membersByReservation[$member->reservation_id][] = $member->name;
        }

        $routeRows = $this->database->table('apollo_reservation_routes')
            ->where('operator_id', $operator)
            ->whereIn('reservation_id', $ids)
            ->whereNotNull('position')
            ->orderBy('position')
            ->get();
        $routesByReservation = [];
        foreach ($routeRows as $route) {
            $rate = $route->rate_status === 'authorized' ? [
                'id'             => $route->rate_id,
                'revision'       => (int) $route->rate_revision,
                'amount'         => (string) $route->rate_amount,
                'child_amount'   => $route->rate_child_amount,
                'infant_amount'  => $route->rate_infant_amount,
                'charge_unit'    => $route->rate_charge_unit,
                'currency'       => $route->rate_currency,
                'vehicle'        => $route->rate_vehicle,
                'max_passengers' => (int) $route->rate_max_passengers,
            ] : null;
            $routesByReservation[$route->reservation_id][] = [
                'id'             => $route->id,
                'origin_id'      => $route->origin_id,
                'destination_id' => $route->destination_id,
                'kind'           => $route->kind,
                'lead_name'      => $route->lead_name,
                'adults'         => $route->adults === null ? null : (int) $route->adults,
                'children'       => $route->children === null ? null : (int) $route->children,
                'infants'        => $route->infants === null ? null : (int) $route->infants,
                'mode'           => $route->mode,
                'scheduled_at'   => ReservationText::formatBusinessInstant(new DateTimeImmutable($route->scheduled_at)),
                'business_date'  => $route->business_date,
                'flight'         => $route->flight,
                'zone_id'        => $route->zone_id,
                'rate_status'    => $route->rate_status,
                'rate'           => $rate,
                'total'          => $route->total_amount === null ? null : (string) $route->total_amount,
                'total_status'   => $route->total_status,
            ];
        }

        $excursionIds = array_column(array_filter($rows, static fn (stdClass $row): bool => $row->type === 'excursion'), 'id');
        $excursions = $excursionIds === [] ? [] : $this->database->table('apollo_reservation_excursions')
            ->where('operator_id', $operator)->whereIn('reservation_id', $excursionIds)->get()->keyBy('reservation_id')->all();

        return array_map(static fn (stdClass $row): array => self::normalizeSnapshot([
            'id'                     => $row->id,
            'code'                   => $row->code,
            'type'                   => $row->type,
            'status'                 => $row->status,
            'status_reason'          => $row->status_reason,
            'branch_id'              => $row->branch_id,
            'holder_name'            => $row->holder_name,
            'email'                  => $row->email,
            'phone'                  => $row->phone,
            'adults'                 => (int) $row->adults,
            'children'               => (int) $row->children,
            'infants'                => (int) $row->infants,
            'members'                => $membersByReservation[$row->id] ?? [],
            'language'               => $row->language,
            'public_notes'           => $row->public_notes,
            'internal_notes'         => $row->internal_notes,
            'source'                 => $row->source,
            'channel'                => $row->channel,
            'agency_id'              => $row->agency_id,
            'contact_id'             => $row->contact_id,
            'agency_reference'       => $row->agency_reference,
            'representative_user_id' => $row->representative_user_id === null ? null : (int) $row->representative_user_id,
            'revision'               => (int) $row->revision,
            ...($row->type === 'excursion'
                ? ['excursion' => self::excursionSnapshot($excursions[$row->id])]
                : ['routes' => $routesByReservation[$row->id] ?? []]),
        ]), $rows);
    }

    /** @return array<string, mixed> */
    private static function excursionSnapshot(stdClass $row): array
    {
        return [
            'excursion_id'   => $row->excursion_id,
            'excursion_name' => $row->excursion_name,
            'service_date'   => $row->service_date,
            'shift_id'       => $row->shift_id,
            'shift_name'     => $row->shift_name,
            'shift_time'     => substr($row->shift_time, 0, 5),
            'lodging_id'     => $row->lodging_id,
            'supplier_id'    => $row->supplier_id,
            'details'        => $row->details,
            'rate_status'    => $row->rate_status,
            'rate'           => $row->rate_status === 'authorized' ? [
                'id'             => $row->rate_id,
                'revision'       => (int) $row->rate_revision,
                'charge_unit'    => $row->rate_charge_unit,
                'currency'       => $row->rate_currency,
                'amount'         => (string) $row->rate_amount,
                'child_amount'   => $row->rate_child_amount,
                'infant_amount'  => $row->rate_infant_amount,
                'max_passengers' => $row->rate_max_passengers === null ? null : (int) $row->rate_max_passengers,
                'unit_name'      => $row->rate_unit_name,
                'unit_capacity'  => $row->rate_unit_capacity === null ? null : (int) $row->rate_unit_capacity,
                'units'          => $row->rate_units === null ? null : (int) $row->rate_units,
            ] : null,
            'lines' => array_map(static fn (array $line): array => [
                'concept'     => $line['concept'],
                'quantity'    => $line['quantity'],
                'unit_amount' => $line['unit_amount'],
                'subtotal'    => $line['subtotal'],
            ], json_decode($row->rate_lines ?? '[]', true, flags: JSON_THROW_ON_ERROR)),
            'total'          => $row->total_amount,
            'total_status'   => $row->total_status,
            'pickup'         => [
                'time'                   => $row->pickup_time === null ? null : substr($row->pickup_time, 0, 5),
                'location'               => $row->pickup_location,
                'instructions'           => $row->pickup_instructions,
                'configuration_id'       => $row->pickup_configuration_id,
                'configuration_revision' => $row->pickup_configuration_revision === null ? null : (int) $row->pickup_configuration_revision,
                'configured_time'        => $row->pickup_configured_time === null ? null : substr($row->pickup_configured_time, 0, 5),
                'configured_location'    => $row->pickup_configured_location,
                'time_overridden'        => (bool) $row->pickup_time_overridden,
                'location_overridden'    => (bool) $row->pickup_location_overridden,
            ],
        ];
    }

    /** @return array<string, mixed> */
    private function event(stdClass $row): array
    {
        return [
            'operation_id'           => $row->operation_id,
            'entity_id'              => $row->entity_id,
            'actor_user_id'          => (int) $row->actor_user_id,
            'before'                 => $row->before === null ? null : self::normalizeSnapshot(json_decode($row->before, true, flags: JSON_THROW_ON_ERROR)),
            'after'                  => self::normalizeSnapshot(json_decode($row->after, true, flags: JSON_THROW_ON_ERROR)),
            'restored_from_revision' => $row->restored_from_revision === null ? null : (int) $row->restored_from_revision,
            'reason'                 => $row->reason,
            'occurred_at'            => (new DateTimeImmutable($row->occurred_at))->setTimezone(new DateTimeZone('UTC'))->format('c'),
        ];
    }

    /** @param array<string, mixed> $reservation @return array<string, mixed> */
    private static function normalizeSnapshot(array $reservation): array
    {
        $reservation['type'] ??= 'transfer';
        $reservation += ['status' => 'active', 'status_reason' => null];
        if ($reservation['type'] === 'excursion') {
            // Snapshots predating excursion rates were always pending.
            $reservation['excursion'] += ['rate' => null, 'lines' => [], 'total_status' => 'rate_pending'];
            $pickup = $reservation['excursion']['pickup'];
            $reservation['excursion']['pickup']['pending'] = ExcursionPickup::isPending($pickup['time'], $pickup['location']);

            return $reservation;
        }
        foreach ($reservation['routes'] as &$route) {
            // Snapshots predating route overrides are kept intact on disk.
            $route += [
                'kind'      => ($route['classification'] ?? null) === 'interhotel' ? 'local' : ($route['classification'] ?? 'arrival'),
                'lead_name' => null,
                'adults'    => null,
                'children'  => null,
                'infants'   => null,
            ];
            unset($route['classification']);
            if (($route['rate'] ?? null) !== null) {
                // Rates frozen before age pricing never declared these amounts.
                $route['rate'] += ['child_amount' => null, 'infant_amount' => null];
            }
            $route['effective'] = RouteTravelers::effective($route, $reservation);
        }

        return $reservation;
    }

    public function runInTransaction(callable $work): mixed
    {
        if (! $this->database instanceof PostgresConnection) {
            throw new RuntimeException('Reservations require PostgreSQL.');
        }

        return $this->database->transaction(fn () => $work(), 3);
    }

    public function activeOperationalTargets(string $fromDate, ?string $operator = null): array
    {
        $bindings = $operator === null ? [$fromDate] : [$fromDate, $operator];
        $operatorFilter = $operator === null ? '' : ' AND res.operator_id = ?';

        $excursionRows = $this->database->select(
            "SELECT
                res.operator_id,
                res.id AS reservation_id,
                res.branch_id,
                exc.supplier_id,
                chg.actor_user_id,
                chg.actor_membership_id,
                chg.occurred_at
            FROM apollo_reservations res
            INNER JOIN apollo_reservation_excursions exc
                ON exc.operator_id = res.operator_id AND exc.reservation_id = res.id
            INNER JOIN LATERAL (
                SELECT actor_user_id, actor_membership_id, occurred_at
                FROM apollo_reservation_changes c
                WHERE c.operator_id = res.operator_id AND c.entity_id = res.id
                ORDER BY c.revision ASC
                LIMIT 1
            ) chg ON true
            WHERE res.status = 'active' AND res.type = 'excursion' AND exc.service_date >= ?".$operatorFilter.'
            ORDER BY res.operator_id ASC, res.id ASC',
            $bindings,
        );

        $transferRows = $this->database->select(
            "SELECT
                res.operator_id,
                res.id AS reservation_id,
                res.branch_id,
                route.id AS route_id,
                route.kind,
                chg.actor_user_id,
                chg.actor_membership_id,
                chg.occurred_at
            FROM apollo_reservations res
            INNER JOIN apollo_reservation_routes route
                ON route.operator_id = res.operator_id AND route.reservation_id = res.id
            INNER JOIN LATERAL (
                SELECT actor_user_id, actor_membership_id, occurred_at
                FROM apollo_reservation_changes c
                WHERE c.operator_id = res.operator_id AND c.entity_id = res.id
                ORDER BY c.revision ASC
                LIMIT 1
            ) chg ON true
            WHERE res.status = 'active' AND res.type = 'transfer' AND route.position IS NOT NULL AND route.business_date >= ?".$operatorFilter.'
            ORDER BY res.operator_id ASC, res.id ASC, route.position ASC',
            $bindings,
        );

        $skippedRow = $this->database->selectOne(
            "SELECT COUNT(*) AS aggregate
            FROM apollo_reservations res
            WHERE res.status = 'active'
                AND (
                    (res.type = 'excursion' AND EXISTS (
                        SELECT 1 FROM apollo_reservation_excursions exc
                        WHERE exc.operator_id = res.operator_id AND exc.reservation_id = res.id AND exc.service_date >= ?
                    ))
                    OR (res.type = 'transfer' AND EXISTS (
                        SELECT 1 FROM apollo_reservation_routes route
                        WHERE route.operator_id = res.operator_id AND route.reservation_id = res.id
                            AND route.position IS NOT NULL AND route.business_date >= ?
                    ))
                )
                AND NOT EXISTS (
                    SELECT 1 FROM apollo_reservation_changes c
                    WHERE c.operator_id = res.operator_id AND c.entity_id = res.id
                )".$operatorFilter,
            $operator === null ? [$fromDate, $fromDate] : [$fromDate, $fromDate, $operator],
        );

        $utc = new DateTimeZone('UTC');
        $targets = [];
        foreach ($excursionRows as $row) {
            $targets[] = [
                'type'                => 'excursion',
                'operator_id'         => (string) $row->operator_id,
                'actor_user_id'       => (int) $row->actor_user_id,
                'actor_membership_id' => (string) $row->actor_membership_id,
                'branch_id'           => $row->branch_id === null ? null : (string) $row->branch_id,
                'reservation_id'      => (string) $row->reservation_id,
                'route_id'            => null,
                'kind'                => null,
                'supplier_id'         => $row->supplier_id === null ? null : (string) $row->supplier_id,
                'occurred_at'         => (new DateTimeImmutable((string) $row->occurred_at))->setTimezone($utc)->format('c'),
            ];
        }
        foreach ($transferRows as $row) {
            $rawKind = (string) $row->kind;
            $targets[] = [
                'type'                => 'transfer',
                'operator_id'         => (string) $row->operator_id,
                'actor_user_id'       => (int) $row->actor_user_id,
                'actor_membership_id' => (string) $row->actor_membership_id,
                'branch_id'           => $row->branch_id === null ? null : (string) $row->branch_id,
                'reservation_id'      => (string) $row->reservation_id,
                'route_id'            => (string) $row->route_id,
                'kind'                => $rawKind === 'interhotel' ? 'local' : $rawKind,
                'supplier_id'         => null,
                'occurred_at'         => (new DateTimeImmutable((string) $row->occurred_at))->setTimezone($utc)->format('c'),
            ];
        }

        return [
            'targets' => $targets,
            'skipped' => (int) ($skippedRow->aggregate ?? 0),
        ];
    }

    private function reservations(string $operator): Builder
    {
        return $this->database->table('apollo_reservations')->where('operator_id', $operator);
    }

    private function changes(string $operator): Builder
    {
        return $this->database->table('apollo_reservation_changes')->where('operator_id', $operator);
    }
}
