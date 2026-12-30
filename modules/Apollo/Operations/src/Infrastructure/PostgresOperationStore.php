<?php

declare(strict_types=1);

namespace Apollo\Operations\Infrastructure;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Operations\Application\OperationConflict;
use Apollo\Operations\Application\Operations;
use Apollo\Operations\Application\OperationStore;
use Apollo\Operations\Domain\OperationClock;
use Apollo\Operations\Domain\OperationServiceProjection;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\PostgresConnection;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\QueryException;
use RuntimeException;
use stdClass;

final readonly class PostgresOperationStore implements OperationStore
{
    /** Once linked, an unplanned service belongs to the branch of its reservation. */
    private const BRANCH = 'CASE WHEN linked.id IS NULL THEN svc.branch_id ELSE linked.branch_id END';

    public function __construct(private ConnectionInterface $database, private OperationClock $clock) {}

    public function atomic(string $operator, string $operationId, callable $work): array
    {
        if (! $this->database instanceof PostgresConnection) {
            throw new RuntimeException('Operations require PostgreSQL.');
        }

        return $this->database->transaction(function () use ($operator, $operationId, $work): array {
            $this->database->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['apollo.operations.'.$operator.'.'.$operationId]);

            return $work();
        }, 3);
    }

    public function previous(string $operator, string $operationId): ?array
    {
        $row = $this->eventQuery($operator)->where('operation_id', $operationId)->first();
        if ($row !== null) {
            return [
                ...$this->event($row),
                'fingerprint'         => $row->fingerprint,
                'actor_membership_id' => $row->actor_membership_id,
            ];
        }
        $row = $this->database->table('apollo_operations_regularization_events')
            ->where('operator_id', $operator)->where('operation_id', $operationId)->first()
            ?? $this->database->table('apollo_operations_service_costs')
                ->where('operator_id', $operator)->where('operation_id', $operationId)->first()
            ?? $this->database->table('apollo_operations_cost_repeats')
                ->where('operator_id', $operator)->where('operation_id', $operationId)->first();

        return $row === null ? null : [
            'actor_user_id'       => (int) $row->actor_user_id,
            'fingerprint'         => (string) $row->fingerprint,
            'actor_membership_id' => $row->actor_membership_id,
        ];
    }

    public function byRouteIds(string $operator, ?string $branchId, array $routeIds): array
    {
        if ($routeIds === []) {
            return [];
        }

        $bundles = $this->bundles($operator, $this->services($operator, $branchId)
            ->where('svc.service_type', 'transfer')
            ->whereIn('svc.id', $this->database->table('apollo_operations_services')
                ->where('operator_id', $operator)->whereIn('route_id', $routeIds)->select('id')
                ->union($this->database->table('apollo_operations_regularizations as link')
                    ->join('apollo_operations_services as origin', function ($join): void {
                        $join->on('origin.operator_id', '=', 'link.operator_id')
                            ->on('origin.id', '=', 'link.linked_service_id');
                    })
                    ->where('link.operator_id', $operator)->whereIn('origin.route_id', $routeIds)->select('link.service_id')))
            ->where('m.closed', false));

        $result = [];
        foreach ($bundles as $bundle) {
            $result[(string) $bundle['service']['route_id']] = $bundle;
        }

        return $result;
    }

    public function byExcursionReservationIds(string $operator, ?string $branchId, array $reservationIds): array
    {
        if ($reservationIds === []) {
            return [];
        }

        $bundles = $this->bundles($operator, $this->services($operator, $branchId)
            ->where('svc.service_type', 'excursion')
            ->whereIn('svc.reservation_id', $reservationIds)
            ->where('m.closed', false));

        $result = [];
        foreach ($bundles as $bundle) {
            $result[$bundle['service']['reservation_id']] = $bundle;
        }

        return $result;
    }

    public function withdrawnOn(string $operator, ?string $branchId, string $businessDate): array
    {
        return $this->bundles($operator, $this->services($operator, $branchId)
            ->where('m.closed', true)
            ->where(static function (Builder $query) use ($businessDate): void {
                // Withdrawals recorded before schedules were frozen have no date of their own.
                $query->whereNull('m.closed_scheduled_at')
                    ->orWhereRaw("(m.closed_scheduled_at >= ?::date::timestamp AT TIME ZONE 'America/Santo_Domingo'
                        AND m.closed_scheduled_at < (?::date + 1)::timestamp AT TIME ZONE 'America/Santo_Domingo')", [$businessDate, $businessDate]);
            }));
    }

    public function unlinkedOn(string $operator, ?string $branchId, array $businessDates): array
    {
        return $businessDates === [] ? [] : $this->bundles($operator, $this->services($operator, $branchId)
            ->whereIn('declared.business_date', $businessDates)
            ->whereNull('regularization.linked_service_id')
            ->where('m.closed', false));
    }

    public function unplanned(string $operator, ?string $branchId, ?string $status, int $page): array
    {
        $query = $this->services($operator, $branchId)->whereNotNull('declared.service_id');
        if ($status !== null) {
            $query->where('regularization.status', $status);
        }
        $bundles = $this->bundles($operator, $query
            ->orderByRaw("CASE WHEN regularization.status IN ('pending', 'investigating') THEN 0 ELSE 1 END")
            ->orderBy('declared.scheduled_at')
            ->orderBy('svc.id')
            ->offset(($page - 1) * Operations::PAGE_SIZE)
            ->limit(Operations::PAGE_SIZE + 1));

        return [
            'data'     => array_slice($bundles, 0, Operations::PAGE_SIZE),
            'page'     => $page,
            'has_more' => $page < Operations::MAX_PAGE && count($bundles) > Operations::PAGE_SIZE,
        ];
    }

    public function suppliedBetween(string $operator, ?string $branchId, string $from, string $to, ?string $supplierId): array
    {
        return $this->bundles($operator, $this->services($operator, $branchId)
            ->where('m.closed', false)
            ->whereNotNull('m.supplier_id')
            ->when($supplierId !== null, static fn (Builder $query): Builder => $query->where('m.supplier_id', $supplierId))
            ->whereRaw('COALESCE((SELECT cost.service_date FROM apollo_operations_service_costs AS cost
                WHERE cost.operator_id = svc.operator_id AND cost.service_id = svc.id
                ORDER BY cost.revision DESC LIMIT 1) BETWEEN ? AND ?, true)', [$from, $to]));
    }

    public function byServiceIds(string $operator, ?string $branchId, array $serviceIds): array
    {
        return $serviceIds === [] ? [] : $this->bundles($operator, $this->services($operator, $branchId)
            ->whereRaw('svc.id = ANY (?::uuid[])', ['{'.implode(',', $serviceIds).'}']));
    }

    public function findByServiceId(string $operator, ?string $branchId, string $serviceId): ?array
    {
        return $this->findOne($operator, $branchId, 'svc.id', $serviceId);
    }

    public function findByMissionId(string $operator, ?string $branchId, string $missionId): ?array
    {
        return $this->findOne($operator, $branchId, 'm.id', $missionId);
    }

    public function saveMissionChange(
        AuthorizedActor $actor,
        string $operationId,
        string $fingerprint,
        string $eventType,
        ?string $reason,
        array $beforeMission,
        array $afterMission,
        ?array $evidence = null,
        ?string $occurredAt = null,
        array $changedFields = [],
    ): array {
        $operator = $actor->operatorId;
        $missionId = $afterMission['id'];

        try {
            $updated = $this->database->table('apollo_operations_missions')
                ->where('operator_id', $operator)
                ->where('id', $missionId)
                ->where('revision', $beforeMission['revision'])
                ->update([
                    'planning_status'     => $afterMission['planning_status'],
                    'execution_status'    => $afterMission['execution_status'],
                    'route_changed'       => $afterMission['route_changed'],
                    'closed'              => $afterMission['closed'],
                    'closed_cause'        => $afterMission['closed_cause'],
                    'closed_scheduled_at' => $afterMission['closed_scheduled_at'],
                    'assignment_kind'     => $afterMission['assignment_kind'],
                    'supplier_id'         => $afterMission['supplier_id'],
                    'driver_name'         => $afterMission['driver_name'],
                    'vehicle_label'       => $afterMission['vehicle_label'],
                    'driver_id'           => $afterMission['driver_id'] ?? null,
                    'vehicle_id'          => $afterMission['vehicle_id'] ?? null,
                    'no_show_evidence'    => ($afterMission['no_show_evidence'] ?? null) === null
                        ? null
                        : json_encode($afterMission['no_show_evidence'], JSON_THROW_ON_ERROR),
                    'revision' => $afterMission['revision'],
                ]);
            if ($updated !== 1) {
                throw new OperationConflict;
            }

            $this->eventQuery($operator)->insert([
                'operator_id'         => $operator,
                'operation_id'        => $operationId,
                'mission_id'          => $missionId,
                'event_type'          => $eventType,
                'actor_user_id'       => $actor->userId,
                'actor_membership_id' => $actor->membershipId,
                'fingerprint'         => $fingerprint,
                'reason'              => $reason,
                'changed_fields'      => json_encode($changedFields, JSON_THROW_ON_ERROR),
                'before'              => json_encode(OperationServiceProjection::eventState($beforeMission), JSON_THROW_ON_ERROR),
                'after'               => json_encode(OperationServiceProjection::eventState($afterMission), JSON_THROW_ON_ERROR),
                'evidence'            => $evidence === null ? null : json_encode($evidence, JSON_THROW_ON_ERROR),
                'occurred_at'         => $occurredAt ?? $this->clock->now()->setTimezone(new DateTimeZone('UTC'))->format('c'),
            ]);
        } catch (QueryException $error) {
            if ($error->getCode() === '23505') {
                throw new OperationConflict;
            }
            throw $error;
        }

        return $afterMission;
    }

    public function events(string $operator, string $missionId, int $page): array
    {
        $rows = $this->eventQuery($operator)
            ->where('mission_id', $missionId)
            ->orderByDesc('revision')
            ->offset(($page - 1) * Operations::EVENTS_PAGE_SIZE)
            ->limit(Operations::EVENTS_PAGE_SIZE + 1)
            ->get();

        return [
            'data'     => $rows->take(Operations::EVENTS_PAGE_SIZE)->map($this->event(...))->all(),
            'page'     => $page,
            'has_more' => $page < Operations::MAX_PAGE && $rows->count() > Operations::EVENTS_PAGE_SIZE,
        ];
    }

    /** @return array{service: array<string, mixed>, mission: array<string, mixed>, stops: list<array<string, mixed>>}|null */
    private function findOne(string $operator, ?string $branchId, string $column, string $id): ?array
    {
        $row = $this->services($operator, $branchId)->where($column, $id)->first();
        if ($row === null) {
            return null;
        }
        $stops = $this->stopsForServices($operator, [(string) $row->service_id])[(string) $row->service_id] ?? [];

        return $this->hydrateRow($row, $stops);
    }

    private function services(string $operator, ?string $branchId): Builder
    {
        $query = $this->database->table('apollo_operations_services as svc')
            ->join('apollo_operations_mission_services as ms', function ($join): void {
                $join->on('ms.operator_id', '=', 'svc.operator_id')
                    ->on('ms.service_id', '=', 'svc.id');
            })
            ->join('apollo_operations_missions as m', function ($join): void {
                $join->on('m.operator_id', '=', 'ms.operator_id')
                    ->on('m.id', '=', 'ms.mission_id');
            })
            ->leftJoin('apollo_operations_unplanned_services as declared', function ($join): void {
                $join->on('declared.operator_id', '=', 'svc.operator_id')
                    ->on('declared.service_id', '=', 'svc.id');
            })
            ->leftJoin('apollo_operations_regularizations as regularization', function ($join): void {
                $join->on('regularization.operator_id', '=', 'svc.operator_id')
                    ->on('regularization.service_id', '=', 'svc.id');
            })
            ->leftJoin('apollo_operations_services as linked', function ($join): void {
                $join->on('linked.operator_id', '=', 'regularization.operator_id')
                    ->on('linked.id', '=', 'regularization.linked_service_id');
            })
            ->where('svc.operator_id', $operator)
            ->selectRaw('COALESCE(linked.route_id, svc.route_id) AS route_id,
                COALESCE(linked.reservation_id, svc.reservation_id) AS reservation_id,
                '.self::BRANCH.' AS branch_id, to_jsonb(declared) AS declared, to_jsonb(regularization) AS regularization')
            ->addSelect([
                'svc.id as service_id',
                'svc.service_type',
                'svc.origin',
                'svc.branch_id as own_branch_id',
                'm.id as mission_id',
                'm.planning_status',
                'm.execution_status',
                'm.route_changed',
                'm.closed',
                'm.closed_cause',
                'm.closed_scheduled_at',
                'm.assignment_kind',
                'm.supplier_id',
                'm.driver_name',
                'm.vehicle_label',
                'm.driver_id',
                'm.vehicle_id',
                'm.no_show_evidence',
                'm.revision',
            ]);

        if ($branchId !== null) {
            $query->whereRaw(self::BRANCH.' = ?', [$branchId]);
        }

        return $query;
    }

    /** @return list<array{service: array<string, mixed>, mission: array<string, mixed>, stops: list<array<string, mixed>>}> */
    private function bundles(string $operator, Builder $query): array
    {
        $rows = $query->get()->all();
        $stopsByService = $this->stopsForServices($operator, array_map(static fn (stdClass $row): string => (string) $row->service_id, $rows));
        $result = [];
        foreach ($rows as $row) {
            $result[] = $this->hydrateRow($row, $stopsByService[(string) $row->service_id] ?? []);
        }

        return $result;
    }

    /**
     * @param  list<string>  $serviceIds
     * @return array<string, list<array{id: string, position: int, stop_type: string}>>
     */
    private function stopsForServices(string $operator, array $serviceIds): array
    {
        if ($serviceIds === []) {
            return [];
        }
        $rows = $this->database->table('apollo_operations_mission_stops')
            ->where('operator_id', $operator)
            ->whereIn('service_id', $serviceIds)
            ->orderBy('position')
            ->get(['id', 'service_id', 'position', 'stop_type']);

        $grouped = [];
        foreach ($rows as $row) {
            $grouped[(string) $row->service_id][] = [
                'id'        => (string) $row->id,
                'position'  => (int) $row->position,
                'stop_type' => (string) $row->stop_type,
            ];
        }

        return $grouped;
    }

    /**
     * @param  list<array{id: string, position: int, stop_type: string}>  $stops
     * @return array{service: array<string, mixed>, mission: array<string, mixed>, stops: list<array{id: string, position: int, stop_type: string}>}
     */
    private function hydrateRow(stdClass $row, array $stops): array
    {
        return [
            'service' => [
                'id'             => (string) $row->service_id,
                'service_type'   => (string) $row->service_type,
                'route_id'       => $row->route_id === null ? null : (string) $row->route_id,
                'reservation_id' => $row->reservation_id === null ? null : (string) $row->reservation_id,
                'branch_id'      => $row->branch_id === null ? null : (string) $row->branch_id,
                'own_branch_id'  => $row->own_branch_id === null ? null : (string) $row->own_branch_id,
                'origin'         => (string) $row->origin,
                'unplanned'      => $row->declared === null ? null : json_decode((string) $row->declared, true, flags: JSON_THROW_ON_ERROR),
                'regularization' => $row->regularization === null ? null : json_decode((string) $row->regularization, true, flags: JSON_THROW_ON_ERROR),
            ],
            'mission' => [
                'id'                  => (string) $row->mission_id,
                'service_type'        => (string) $row->service_type,
                'planning_status'     => (string) $row->planning_status,
                'execution_status'    => (string) $row->execution_status,
                'route_changed'       => (bool) $row->route_changed,
                'closed'              => (bool) $row->closed,
                'closed_cause'        => $row->closed_cause === null ? null : (string) $row->closed_cause,
                'closed_scheduled_at' => $row->closed_scheduled_at === null ? null : (string) $row->closed_scheduled_at,
                'assignment_kind'     => $row->assignment_kind === null ? null : (string) $row->assignment_kind,
                'supplier_id'         => $row->supplier_id === null ? null : (string) $row->supplier_id,
                'driver_name'         => $row->driver_name === null ? null : (string) $row->driver_name,
                'vehicle_label'       => $row->vehicle_label === null ? null : (string) $row->vehicle_label,
                'driver_id'           => $row->driver_id === null ? null : (string) $row->driver_id,
                'vehicle_id'          => $row->vehicle_id === null ? null : (string) $row->vehicle_id,
                'no_show_evidence'    => $row->no_show_evidence === null ? null : json_decode((string) $row->no_show_evidence, true, flags: JSON_THROW_ON_ERROR),
                'revision'            => (int) $row->revision,
            ],
            'stops' => $stops,
        ];
    }

    /** @return array<string, mixed> */
    private function event(stdClass $row): array
    {
        return [
            'operation_id'   => (string) $row->operation_id,
            'mission_id'     => (string) $row->mission_id,
            'event_type'     => (string) $row->event_type,
            'actor_user_id'  => (int) $row->actor_user_id,
            'reason'         => $row->reason === null ? null : (string) $row->reason,
            'changed_fields' => json_decode((string) $row->changed_fields, true, flags: JSON_THROW_ON_ERROR),
            'before'         => $row->before === null ? null : json_decode((string) $row->before, true, flags: JSON_THROW_ON_ERROR),
            'after'          => json_decode((string) $row->after, true, flags: JSON_THROW_ON_ERROR),
            'evidence'       => ($row->evidence ?? null) === null ? null : json_decode((string) $row->evidence, true, flags: JSON_THROW_ON_ERROR),
            'occurred_at'    => (new DateTimeImmutable((string) $row->occurred_at))->setTimezone(new DateTimeZone('UTC'))->format('c'),
        ];
    }

    private function eventQuery(string $operator): Builder
    {
        return $this->database->table('apollo_operations_mission_events')->where('operator_id', $operator);
    }
}
