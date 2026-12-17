<?php

declare(strict_types=1);

namespace Apollo\Reservations\Infrastructure;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Reservations\Application\ReservationCommand;
use Apollo\Reservations\Application\ReservationConflict;
use Apollo\Reservations\Application\Reservations;
use Apollo\Reservations\Application\ReservationStore;
use Apollo\Reservations\Domain\FrozenRate;
use Apollo\Reservations\Domain\ReservationText;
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

        return $row === null ? null : [
            ...$this->event($row),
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

    public function list(string $operator, ?string $branchId, array $filters, int $page): array
    {
        $query = $this->database->table('apollo_reservations as res')
            ->join('apollo_reservation_routes as route', function ($join): void {
                $join->on('route.operator_id', '=', 'res.operator_id')
                    ->on('route.reservation_id', '=', 'res.id')
                    ->where('route.position', '=', 1);
            })
            ->where('res.operator_id', $operator)
            ->select('res.*');

        if ($branchId !== null) {
            $query->where('res.branch_id', $branchId);
        }
        if (isset($filters['date_from'])) {
            $query->where('route.business_date', '>=', $filters['date_from']);
        }
        if (isset($filters['date_to'])) {
            $query->where('route.business_date', '<=', $filters['date_to']);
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
            $query->where('route.rate_status', $filters['rate_status']);
        }

        $rows = $query->orderBy('route.scheduled_at')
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

    public function save(AuthorizedActor $actor, ReservationCommand $command, FrozenRate $rate, ?array $before): array
    {
        $operator = $actor->operatorId;
        $header = $command->header;
        $route = $command->route;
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
        ];

        $branchId = $before === null ? $actor->branchId : $before['branch_id'];
        $code = $before === null ? $this->nextCode($operator) : $before['code'];
        $routeId = $before === null ? (string) Str::uuid() : $before['routes'][0]['id'];

        try {
            if ($command->expectedRevision === 0) {
                $this->database->table('apollo_reservations')->insert([
                    ...$headerValues,
                    'operator_id' => $operator,
                    'id'          => $command->id,
                    'branch_id'   => $branchId,
                    'code'        => $code,
                    'type'        => 'transfer',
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

        $routeValues = [
            'origin_id'           => $route->originId,
            'destination_id'      => $route->destinationId,
            'classification'      => 'arrival',
            'mode'                => $route->mode,
            'scheduled_at'        => $route->scheduledAt->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.uP'),
            'business_date'       => $route->businessDate,
            'flight'              => $route->flight,
            'zone_id'             => $rate->zoneId,
            'rate_status'         => $rate->rateStatus,
            'rate_id'             => $rate->rate['id'] ?? null,
            'rate_revision'       => $rate->rate['revision'] ?? null,
            'rate_amount'         => $rate->rate['amount'] ?? null,
            'rate_charge_unit'    => $rate->rate['charge_unit'] ?? null,
            'rate_currency'       => $rate->rate['currency'] ?? null,
            'rate_vehicle'        => $rate->rate['vehicle'] ?? null,
            'rate_max_passengers' => $rate->rate['max_passengers'] ?? null,
            'total_amount'        => $rate->total,
            'total_status'        => $rate->totalStatus,
        ];

        if ($before === null) {
            $this->database->table('apollo_reservation_routes')->insert([
                ...$routeValues,
                'operator_id'    => $operator,
                'id'             => $routeId,
                'reservation_id' => $command->id,
                'position'       => 1,
            ]);
        } else {
            $updated = $this->database->table('apollo_reservation_routes')
                ->where('operator_id', $operator)
                ->where('id', $routeId)
                ->where('reservation_id', $command->id)
                ->update($routeValues);
            if ($updated !== 1) {
                throw new ReservationConflict;
            }
        }

        $after = [
            'id'                     => $command->id,
            'code'                   => $code,
            'type'                   => 'transfer',
            'branch_id'              => $branchId,
            'holder_name'            => $header->holderName,
            'email'                  => $header->email,
            'phone'                  => $header->phone,
            'adults'                 => $header->adults,
            'children'               => $header->children,
            'infants'                => $header->infants,
            'members'                => $header->members,
            'language'               => $header->language,
            'public_notes'           => $header->publicNotes,
            'internal_notes'         => $header->internalNotes,
            'source'                 => $header->source,
            'channel'                => $header->channel,
            'agency_id'              => $header->agencyId,
            'contact_id'             => $header->contactId,
            'agency_reference'       => $header->agencyReference,
            'representative_user_id' => $header->representativeUserId,
            'revision'               => $revision,
            'routes'                 => [[
                'id'             => $routeId,
                'origin_id'      => $route->originId,
                'destination_id' => $route->destinationId,
                'classification' => 'arrival',
                'mode'           => $route->mode,
                'scheduled_at'   => ReservationText::formatBusinessInstant($route->scheduledAt),
                'business_date'  => $route->businessDate,
                'flight'         => $route->flight,
                'zone_id'        => $rate->zoneId,
                'rate_status'    => $rate->rateStatus,
                'rate'           => $rate->rate,
                'total'          => $rate->total,
                'total_status'   => $rate->totalStatus,
            ]],
        ];

        $this->changes($operator)->insert([
            'operator_id'         => $operator,
            'operation_id'        => $command->operationId,
            'entity_id'           => $command->id,
            'actor_user_id'       => $actor->userId,
            'actor_membership_id' => $actor->membershipId,
            'fingerprint'         => $command->fingerprint(),
            'before'              => $before === null ? null : json_encode($before, JSON_THROW_ON_ERROR),
            'after'               => json_encode($after, JSON_THROW_ON_ERROR),
            'occurred_at'         => gmdate('c'),
        ]);

        return $after;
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
            ->orderBy('position')
            ->get();
        $routesByReservation = [];
        foreach ($routeRows as $route) {
            $rate = $route->rate_status === 'authorized' ? [
                'id'             => $route->rate_id,
                'revision'       => (int) $route->rate_revision,
                'amount'         => (string) $route->rate_amount,
                'charge_unit'    => $route->rate_charge_unit,
                'currency'       => $route->rate_currency,
                'vehicle'        => $route->rate_vehicle,
                'max_passengers' => (int) $route->rate_max_passengers,
            ] : null;
            $routesByReservation[$route->reservation_id][] = [
                'id'             => $route->id,
                'origin_id'      => $route->origin_id,
                'destination_id' => $route->destination_id,
                'classification' => $route->classification,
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

        return array_map(static fn (stdClass $row): array => [
            'id'                     => $row->id,
            'code'                   => $row->code,
            'type'                   => $row->type,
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
            'routes'                 => $routesByReservation[$row->id] ?? [],
        ], $rows);
    }

    /** @return array<string, mixed> */
    private function event(stdClass $row): array
    {
        return [
            'operation_id'  => $row->operation_id,
            'entity_id'     => $row->entity_id,
            'actor_user_id' => (int) $row->actor_user_id,
            'before'        => $row->before === null ? null : json_decode($row->before, true, flags: JSON_THROW_ON_ERROR),
            'after'         => json_decode($row->after, true, flags: JSON_THROW_ON_ERROR),
            'occurred_at'   => (new DateTimeImmutable($row->occurred_at))->setTimezone(new DateTimeZone('UTC'))->format('c'),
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
