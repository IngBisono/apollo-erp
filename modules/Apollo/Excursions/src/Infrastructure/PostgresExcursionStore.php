<?php

declare(strict_types=1);

namespace Apollo\Excursions\Infrastructure;

use Apollo\Excursions\Application\ExcursionCommand;
use Apollo\Excursions\Application\Excursions;
use Apollo\Excursions\Application\ExcursionStore;
use Apollo\Excursions\Application\PickupCommand;
use Apollo\Excursions\Domain\ExcursionConflict;
use Apollo\Identity\Contracts\AuthorizedActor;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\PostgresConnection;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\QueryException;
use Illuminate\Support\Str;
use RuntimeException;
use stdClass;

final readonly class PostgresExcursionStore implements ExcursionStore
{
    public function __construct(private ConnectionInterface $database) {}

    public function nextId(): string
    {
        return (string) Str::uuid();
    }

    public function atomic(string $operator, string $operationId, callable $work): array
    {
        if (! $this->database instanceof PostgresConnection) {
            throw new RuntimeException('Excursions require PostgreSQL.');
        }

        return $this->database->transaction(function () use ($operator, $operationId, $work): array {
            $this->database->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['apollo.excursions.'.$operator.'.'.$operationId]);

            return $work();
        }, 3);
    }

    public function previous(string $operator, string $operationId): ?array
    {
        $row = $this->changes($operator)->where('operation_id', $operationId)->first();

        return $row === null ? null : [
            ...$this->event($row),
            'entity'              => (string) $row->entity,
            'fingerprint'         => (string) $row->fingerprint,
            'actor_membership_id' => (string) $row->actor_membership_id,
        ];
    }

    public function listExcursions(string $operator, array $filters, int $page): array
    {
        $query = $this->excursions($operator);
        if (isset($filters['active'])) {
            $query->where('active', $filters['active']);
        }
        if (isset($filters['name'])) {
            $query->whereRaw('strpos(normalized_name, apollo_excursions_normalize(?)) > 0', [$filters['name']]);
        }

        $rows = $query->orderBy('normalized_name')
            ->orderBy('id')
            ->offset(($page - 1) * Excursions::PAGE_SIZE)
            ->limit(Excursions::PAGE_SIZE + 1)
            ->get();

        $visible = $rows->take(Excursions::PAGE_SIZE)->all();

        return [
            'data'     => $this->hydrateExcursions($operator, $visible),
            'page'     => $page,
            'has_more' => $page < Excursions::MAX_PAGE && $rows->count() > Excursions::PAGE_SIZE,
        ];
    }

    public function findExcursion(string $operator, string $id): ?array
    {
        $row = $this->excursions($operator)->where('id', $id)->first();
        if ($row === null) {
            return null;
        }

        return $this->hydrateExcursions($operator, [$row])[0];
    }

    public function orderedIds(string $operator): array
    {
        return $this->excursions($operator)->orderBy('normalized_name')->orderBy('id')->pluck('id')->all();
    }

    public function lockExcursion(string $operator, string $excursionId): void
    {
        $this->database->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['apollo.excursions.entity.'.$operator.'.'.$excursionId]);
        $this->excursions($operator)->where('id', $excursionId)->lockForUpdate()->value('id');
    }

    public function saveExcursion(AuthorizedActor $actor, ExcursionCommand $command, array $resolvedShifts, ?array $before): array
    {
        $operator = $actor->operatorId;
        $input = $command->input;
        $revision = $command->expectedRevision + 1;

        $values = [
            'name'               => $input->name,
            'description'        => $input->description,
            'active'             => $input->active,
            'duration_minutes'   => $input->durationMinutes,
            'transport_included' => $input->transportIncluded,
            'children_allowed'   => $input->childrenAllowed,
            'infants_allowed'    => $input->infantsAllowed,
            'min_passengers'     => $input->minPassengers,
            'max_passengers'     => $input->maxPassengers,
            'weekdays'           => json_encode($input->weekdays, JSON_THROW_ON_ERROR),
            'seasons'            => json_encode($input->seasons, JSON_THROW_ON_ERROR),
            'closed_dates'       => json_encode($input->closedDates, JSON_THROW_ON_ERROR),
            'supplier_ids'       => json_encode($input->supplierIds, JSON_THROW_ON_ERROR),
            'revision'           => $revision,
        ];

        try {
            if ($command->expectedRevision === 0) {
                $this->database->table('apollo_excursions')->insert([
                    ...$values,
                    'operator_id' => $operator,
                    'id'          => $command->id,
                ]);
            } elseif ($this->excursions($operator)->where('id', $command->id)
                ->where('revision', $command->expectedRevision)
                ->update($values) !== 1) {
                throw new ExcursionConflict;
            }
        } catch (QueryException $error) {
            if ($error->getCode() === '23505') {
                throw new ExcursionConflict;
            }
            throw $error;
        }

        $priorIds = array_column($before['shifts'] ?? [], 'id');
        foreach ($resolvedShifts as $index => $shift) {
            $position = $index + 1;
            $shiftValues = [
                'position'       => $position,
                'name'           => $shift['name'],
                'departure_time' => $shift['departure_time'],
                'active'         => $shift['active'],
            ];
            if (in_array($shift['id'], $priorIds, true)) {
                $this->database->table('apollo_excursion_shifts')
                    ->where('operator_id', $operator)
                    ->where('excursion_id', $command->id)
                    ->where('id', $shift['id'])
                    ->update($shiftValues);
            } else {
                $this->database->table('apollo_excursion_shifts')->insert([
                    ...$shiftValues,
                    'operator_id'  => $operator,
                    'excursion_id' => $command->id,
                    'id'           => $shift['id'],
                ]);
            }
        }

        $after = [
            'id'                 => $command->id,
            'name'               => $input->name,
            'description'        => $input->description,
            'active'             => $input->active,
            'duration_minutes'   => $input->durationMinutes,
            'transport_included' => $input->transportIncluded,
            'children_allowed'   => $input->childrenAllowed,
            'infants_allowed'    => $input->infantsAllowed,
            'min_passengers'     => $input->minPassengers,
            'max_passengers'     => $input->maxPassengers,
            'weekdays'           => $input->weekdays,
            'seasons'            => $input->seasons,
            'closed_dates'       => $input->closedDates,
            'shifts'             => $resolvedShifts,
            'supplier_ids'       => $input->supplierIds,
            'revision'           => $revision,
        ];

        $occurredAt = gmdate('c');
        $this->changes($operator)->insert([
            'operator_id'         => $operator,
            'operation_id'        => $command->operationId,
            'actor_user_id'       => $actor->userId,
            'actor_membership_id' => $actor->membershipId,
            'entity'              => 'excursions',
            'entity_id'           => $command->id,
            'fingerprint'         => $command->fingerprint(),
            'before'              => $before === null ? null : json_encode($before, JSON_THROW_ON_ERROR),
            'after'               => json_encode($after, JSON_THROW_ON_ERROR),
            'occurred_at'         => $occurredAt,
        ]);

        if ($before !== null) {
            $inactiveShiftIds = [];
            foreach ($resolvedShifts as $shift) {
                if (! $shift['active']) {
                    $inactiveShiftIds[] = $shift['id'];
                }
            }
            $this->deactivateOrphanedPickups(
                $actor,
                $command->id,
                $command->operationId,
                $inactiveShiftIds,
                $input->supplierIds,
                $occurredAt,
            );
        }

        return $after;
    }

    /**
     * @param  list<string>  $inactiveShiftIds
     * @param  list<string>  $activeSupplierIds
     */
    private function deactivateOrphanedPickups(
        AuthorizedActor $actor,
        string $excursionId,
        string $excursionOperationId,
        array $inactiveShiftIds,
        array $activeSupplierIds,
        string $occurredAt,
    ): void {
        $operator = $actor->operatorId;
        $rows = $this->pickups($operator)
            ->where('excursion_id', $excursionId)
            ->where('active', true)
            ->where(function (Builder $query) use ($inactiveShiftIds, $activeSupplierIds): void {
                if ($inactiveShiftIds !== []) {
                    $query->whereIn('shift_id', $inactiveShiftIds);
                }
                $method = $inactiveShiftIds !== [] ? 'orWhere' : 'where';
                $query->$method(function (Builder $supplierQuery) use ($activeSupplierIds): void {
                    $supplierQuery->whereNotNull('supplier_id');
                    if ($activeSupplierIds !== []) {
                        $supplierQuery->whereNotIn('supplier_id', $activeSupplierIds);
                    }
                });
            })
            ->orderBy('id')
            ->lockForUpdate()
            ->get();

        foreach ($rows as $row) {
            $pickupBefore = $this->hydratePickup($row);
            $pickupAfter = [
                ...$pickupBefore,
                'active'   => false,
                'revision' => $pickupBefore['revision'] + 1,
            ];
            if ($this->pickups($operator)
                ->where('excursion_id', $excursionId)
                ->where('id', $pickupBefore['id'])
                ->where('revision', $pickupBefore['revision'])
                ->update(['active' => false, 'revision' => $pickupAfter['revision']]) !== 1) {
                throw new ExcursionConflict;
            }
            $this->changes($operator)->insert([
                'operator_id'         => $operator,
                'operation_id'        => $this->nextId(),
                'actor_user_id'       => $actor->userId,
                'actor_membership_id' => $actor->membershipId,
                'entity'              => 'pickups',
                'entity_id'           => $pickupBefore['id'],
                'fingerprint'         => hash('sha256', json_encode([
                    'pickup_cascade_deactivate',
                    $excursionOperationId,
                    $excursionId,
                    $pickupBefore['id'],
                    $pickupAfter['revision'],
                ], JSON_THROW_ON_ERROR)),
                'before'              => json_encode($pickupBefore, JSON_THROW_ON_ERROR),
                'after'               => json_encode($pickupAfter, JSON_THROW_ON_ERROR),
                'occurred_at'         => $occurredAt,
            ]);
        }
    }

    public function listPickups(string $operator, string $excursionId, array $filters, int $page): array
    {
        $query = $this->pickups($operator)->where('excursion_id', $excursionId);
        if (isset($filters['place_id'])) {
            $query->where('place_id', $filters['place_id']);
        }
        if (isset($filters['shift_id'])) {
            $query->where('shift_id', $filters['shift_id']);
        }
        if (isset($filters['active'])) {
            $query->where('active', $filters['active']);
        }

        $rows = $query->orderBy('place_id')
            ->orderBy('pickup_time')
            ->orderBy('id')
            ->offset(($page - 1) * Excursions::PAGE_SIZE)
            ->limit(Excursions::PAGE_SIZE + 1)
            ->get();

        $visible = $rows->take(Excursions::PAGE_SIZE)->all();

        return [
            'data'     => array_map($this->hydratePickup(...), $visible),
            'page'     => $page,
            'has_more' => $page < Excursions::MAX_PAGE && $rows->count() > Excursions::PAGE_SIZE,
        ];
    }

    public function findPickup(string $operator, string $excursionId, string $pickupId): ?array
    {
        $row = $this->pickups($operator)
            ->where('excursion_id', $excursionId)
            ->where('id', $pickupId)
            ->first();

        return $row === null ? null : $this->hydratePickup($row);
    }

    public function activePickupsForPlace(string $operator, string $excursionId, string $placeId): array
    {
        $rows = $this->pickups($operator)
            ->where('excursion_id', $excursionId)
            ->where('place_id', $placeId)
            ->where('active', true)
            ->orderBy('id')
            ->get()
            ->all();

        return array_map($this->hydratePickup(...), $rows);
    }

    public function savePickup(AuthorizedActor $actor, PickupCommand $command, ?array $before): array
    {
        $operator = $actor->operatorId;
        $input = $command->input;
        $revision = $command->expectedRevision + 1;

        $values = [
            'place_id'     => $input->placeId,
            'shift_id'     => $input->shiftId,
            'supplier_id'  => $input->supplierId,
            'pickup_time'  => $input->pickupTime,
            'location'     => $input->location,
            'instructions' => $input->instructions,
            'active'       => $input->active,
            'revision'     => $revision,
        ];

        try {
            if ($command->expectedRevision === 0) {
                $this->database->table('apollo_excursion_pickups')->insert([
                    ...$values,
                    'operator_id'  => $operator,
                    'id'           => $command->id,
                    'excursion_id' => $command->excursionId,
                ]);
            } elseif ($this->pickups($operator)
                ->where('excursion_id', $command->excursionId)
                ->where('id', $command->id)
                ->where('revision', $command->expectedRevision)
                ->update($values) !== 1) {
                throw new ExcursionConflict;
            }
        } catch (QueryException $error) {
            if ($error->getCode() === '23505') {
                throw new ExcursionConflict;
            }
            throw $error;
        }

        $after = [
            'id'           => $command->id,
            'excursion_id' => $command->excursionId,
            'place_id'     => $input->placeId,
            'shift_id'     => $input->shiftId,
            'supplier_id'  => $input->supplierId,
            'pickup_time'  => $input->pickupTime,
            'location'     => $input->location,
            'instructions' => $input->instructions,
            'active'       => $input->active,
            'revision'     => $revision,
        ];

        $this->changes($operator)->insert([
            'operator_id'         => $operator,
            'operation_id'        => $command->operationId,
            'actor_user_id'       => $actor->userId,
            'actor_membership_id' => $actor->membershipId,
            'entity'              => 'pickups',
            'entity_id'           => $command->id,
            'fingerprint'         => $command->fingerprint(),
            'before'              => $before === null ? null : json_encode($before, JSON_THROW_ON_ERROR),
            'after'               => json_encode($after, JSON_THROW_ON_ERROR),
            'occurred_at'         => gmdate('c'),
        ]);

        return $after;
    }

    public function history(string $operator, string $entity, string $entityId, int $page): array
    {
        $rows = $this->changes($operator)
            ->where('entity', $entity)
            ->where('entity_id', $entityId)
            ->orderByDesc('revision')
            ->offset(($page - 1) * Excursions::HISTORY_PAGE_SIZE)
            ->limit(Excursions::HISTORY_PAGE_SIZE + 1)
            ->get();

        return [
            'data'     => $rows->take(Excursions::HISTORY_PAGE_SIZE)->map($this->event(...))->all(),
            'page'     => $page,
            'has_more' => $page < Excursions::MAX_PAGE && $rows->count() > Excursions::HISTORY_PAGE_SIZE,
        ];
    }

    /**
     * @param  list<stdClass>  $rows
     * @return list<array<string, mixed>>
     */
    private function hydrateExcursions(string $operator, array $rows): array
    {
        if ($rows === []) {
            return [];
        }

        $ids = array_map(static fn (stdClass $row): string => (string) $row->id, $rows);
        $shiftRows = $this->database->table('apollo_excursion_shifts')
            ->where('operator_id', $operator)
            ->whereIn('excursion_id', $ids)
            ->orderBy('position')
            ->orderBy('id')
            ->get();

        $shiftsByExcursion = [];
        foreach ($shiftRows as $shift) {
            $shiftsByExcursion[(string) $shift->excursion_id][] = [
                'id'             => (string) $shift->id,
                'name'           => (string) $shift->name,
                'departure_time' => (string) $shift->departure_time,
                'active'         => (bool) $shift->active,
            ];
        }

        return array_map(static fn (stdClass $row): array => [
            'id'                 => (string) $row->id,
            'name'               => (string) $row->name,
            'description'        => $row->description === null ? null : (string) $row->description,
            'active'             => (bool) $row->active,
            'duration_minutes'   => $row->duration_minutes === null ? null : (int) $row->duration_minutes,
            'transport_included' => (bool) $row->transport_included,
            'children_allowed'   => (bool) $row->children_allowed,
            'infants_allowed'    => (bool) $row->infants_allowed,
            'min_passengers'     => $row->min_passengers === null ? null : (int) $row->min_passengers,
            'max_passengers'     => $row->max_passengers === null ? null : (int) $row->max_passengers,
            'weekdays'           => json_decode((string) $row->weekdays, true, flags: JSON_THROW_ON_ERROR),
            'seasons'            => json_decode((string) $row->seasons, true, flags: JSON_THROW_ON_ERROR),
            'closed_dates'       => json_decode((string) $row->closed_dates, true, flags: JSON_THROW_ON_ERROR),
            'shifts'             => $shiftsByExcursion[(string) $row->id] ?? [],
            'supplier_ids'       => json_decode((string) $row->supplier_ids, true, flags: JSON_THROW_ON_ERROR),
            'revision'           => (int) $row->revision,
        ], $rows);
    }

    /** @return array<string, mixed> */
    private function hydratePickup(stdClass $row): array
    {
        return [
            'id'           => (string) $row->id,
            'excursion_id' => (string) $row->excursion_id,
            'place_id'     => (string) $row->place_id,
            'shift_id'     => $row->shift_id === null ? null : (string) $row->shift_id,
            'supplier_id'  => $row->supplier_id === null ? null : (string) $row->supplier_id,
            'pickup_time'  => (string) $row->pickup_time,
            'location'     => (string) $row->location,
            'instructions' => $row->instructions === null ? null : (string) $row->instructions,
            'active'       => (bool) $row->active,
            'revision'     => (int) $row->revision,
        ];
    }

    /** @return array<string, mixed> */
    private function event(stdClass $row): array
    {
        return [
            'operation_id'  => (string) $row->operation_id,
            'entity_id'     => (string) $row->entity_id,
            'actor_user_id' => (int) $row->actor_user_id,
            'before'        => $row->before === null ? null : json_decode((string) $row->before, true, flags: JSON_THROW_ON_ERROR),
            'after'         => json_decode((string) $row->after, true, flags: JSON_THROW_ON_ERROR),
            'occurred_at'   => (new DateTimeImmutable((string) $row->occurred_at))->setTimezone(new DateTimeZone('UTC'))->format('c'),
        ];
    }

    private function excursions(string $operator): Builder
    {
        return $this->database->table('apollo_excursions')->where('operator_id', $operator);
    }

    private function pickups(string $operator): Builder
    {
        return $this->database->table('apollo_excursion_pickups')->where('operator_id', $operator);
    }

    private function changes(string $operator): Builder
    {
        return $this->database->table('apollo_excursion_changes')->where('operator_id', $operator);
    }
}
