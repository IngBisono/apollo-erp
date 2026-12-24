<?php

declare(strict_types=1);

namespace Apollo\Operations\Infrastructure;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Operations\Application\Fleet;
use Apollo\Operations\Application\FleetCommand;
use Apollo\Operations\Application\FleetStore;
use Apollo\Operations\Application\OperationConflict;
use Apollo\Operations\Domain\FleetKind;
use Apollo\Operations\Domain\OperationClock;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\PostgresConnection;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\QueryException;
use RuntimeException;
use stdClass;

final readonly class PostgresFleetStore implements FleetStore
{
    private const JSON_COLUMNS = ['languages', 'unavailability'];

    public function __construct(private ConnectionInterface $database, private OperationClock $clock) {}

    public function atomic(string $operator, string $operationId, callable $work): array
    {
        if (! $this->database instanceof PostgresConnection) {
            throw new RuntimeException('Operations require PostgreSQL.');
        }

        return $this->database->transaction(function () use ($operator, $operationId, $work): array {
            $this->database->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['apollo.operations.fleet.'.$operator.'.'.$operationId]);

            return $work();
        }, 3);
    }

    public function previous(string $operator, string $operationId): ?array
    {
        $row = $this->changes($operator)->where('operation_id', $operationId)->first();

        return $row === null ? null : [
            ...$this->change($row),
            'entity'              => (string) $row->entity,
            'fingerprint'         => (string) $row->fingerprint,
            'actor_membership_id' => (string) $row->actor_membership_id,
        ];
    }

    public function list(string $operator, FleetKind $kind, array $filters, int $page): array
    {
        $query = $this->resources($operator, $kind);
        if (isset($filters['active'])) {
            $query->where('active', $filters['active']);
        }
        if (isset($filters['q'])) {
            $query->where(static function (Builder $match) use ($kind, $filters): void {
                $match->whereRaw('strpos(normalized_name, apollo_operations_normalize(?)) > 0', [$filters['q']]);
                if ($kind === FleetKind::Vehicle) {
                    $match->orWhereRaw('strpos(normalized_plate, apollo_operations_normalize(?)) > 0', [$filters['q']]);
                }
            });
        }
        $rows = $query->orderBy('normalized_name')
            ->orderBy('id')
            ->offset(($page - 1) * Fleet::PAGE_SIZE)
            ->limit(Fleet::PAGE_SIZE + 1)
            ->get();

        return [
            'data'     => array_map(fn (stdClass $row): array => $this->hydrate($kind, $row), $rows->take(Fleet::PAGE_SIZE)->all()),
            'page'     => $page,
            'has_more' => $page < Fleet::MAX_PAGE && $rows->count() > Fleet::PAGE_SIZE,
        ];
    }

    public function all(string $operator, FleetKind $kind, ?array $ids = null): array
    {
        $query = $this->resources($operator, $kind);
        if ($ids !== null) {
            $query->whereIn('id', $ids);
        }

        return array_map(fn (stdClass $row): array => $this->hydrate($kind, $row),
            $query->orderByDesc('active')->orderBy('normalized_name')->orderBy('id')->get()->all());
    }

    public function find(string $operator, FleetKind $kind, string $id): ?array
    {
        $row = $this->resources($operator, $kind)->where('id', $id)->first();

        return $row === null ? null : $this->hydrate($kind, $row);
    }

    public function lock(string $operator, FleetKind $kind, string $id): ?array
    {
        $row = $this->resources($operator, $kind)->where('id', $id)->lockForUpdate()->first();

        return $row === null ? null : $this->hydrate($kind, $row);
    }

    public function save(AuthorizedActor $actor, FleetCommand $command, ?array $before): array
    {
        $operator = $actor->operatorId;
        $kind = $command->input->kind();
        $values = [...$command->input->toArray(), 'revision' => $command->expectedRevision + 1];
        $columns = $values;
        foreach (self::JSON_COLUMNS as $column) {
            if (isset($columns[$column])) {
                $columns[$column] = json_encode($columns[$column], JSON_THROW_ON_ERROR);
            }
        }
        $after = ['id' => $command->id, ...$values];

        try {
            if ($before === null) {
                $this->database->table($this->table($kind))->insert([...$columns, 'operator_id' => $operator, 'id' => $command->id]);
            } elseif ($this->resources($operator, $kind)->where('id', $command->id)
                ->where('revision', $command->expectedRevision)
                ->update($columns) !== 1) {
                throw new OperationConflict;
            }
            $this->changes($operator)->insert([
                'operator_id'         => $operator,
                'operation_id'        => $command->operationId,
                'actor_user_id'       => $actor->userId,
                'actor_membership_id' => $actor->membershipId,
                'entity'              => $kind->value,
                'entity_id'           => $command->id,
                'fingerprint'         => $command->fingerprint(),
                'before'              => $before === null ? null : json_encode($before, JSON_THROW_ON_ERROR),
                'after'               => json_encode($after, JSON_THROW_ON_ERROR),
                'occurred_at'         => $this->clock->now()->setTimezone(new DateTimeZone('UTC'))->format('c'),
            ]);
        } catch (QueryException $error) {
            if ($error->getCode() === '23505') {
                throw new OperationConflict;
            }
            throw $error;
        }

        return $after;
    }

    public function history(string $operator, FleetKind $kind, string $id, int $page): array
    {
        $rows = $this->changes($operator)
            ->where('entity', $kind->value)
            ->where('entity_id', $id)
            ->orderByDesc('revision')
            ->offset(($page - 1) * Fleet::HISTORY_PAGE_SIZE)
            ->limit(Fleet::HISTORY_PAGE_SIZE + 1)
            ->get();

        return [
            'data'     => $rows->take(Fleet::HISTORY_PAGE_SIZE)->map($this->change(...))->all(),
            'page'     => $page,
            'has_more' => $page < Fleet::MAX_PAGE && $rows->count() > Fleet::HISTORY_PAGE_SIZE,
        ];
    }

    /** @return array<string, mixed> */
    private function hydrate(FleetKind $kind, stdClass $row): array
    {
        $common = [
            'id'             => (string) $row->id,
            'name'           => (string) $row->name,
            'active'         => (bool) $row->active,
            'unavailability' => json_decode((string) $row->unavailability, true, flags: JSON_THROW_ON_ERROR),
            'revision'       => (int) $row->revision,
        ];

        return $kind === FleetKind::Driver ? [
            ...$common,
            'phone'              => $row->phone === null ? null : (string) $row->phone,
            'languages'          => json_decode((string) $row->languages, true, flags: JSON_THROW_ON_ERROR),
            'license_expires_on' => $row->license_expires_on === null ? null : (string) $row->license_expires_on,
        ] : [
            ...$common,
            'plate'              => $row->plate === null ? null : (string) $row->plate,
            'vehicle_type'       => (string) $row->vehicle_type,
            'passenger_capacity' => (int) $row->passenger_capacity,
            'luggage_capacity'   => $row->luggage_capacity === null ? null : (int) $row->luggage_capacity,
        ];
    }

    /** @return array<string, mixed> */
    private function change(stdClass $row): array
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

    private function table(FleetKind $kind): string
    {
        return 'apollo_operations_'.$kind->value;
    }

    private function resources(string $operator, FleetKind $kind): Builder
    {
        return $this->database->table($this->table($kind))->where('operator_id', $operator);
    }

    private function changes(string $operator): Builder
    {
        return $this->database->table('apollo_operations_fleet_changes')->where('operator_id', $operator);
    }
}
