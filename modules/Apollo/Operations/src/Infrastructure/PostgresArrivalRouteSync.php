<?php

declare(strict_types=1);

namespace Apollo\Operations\Infrastructure;

use Apollo\Operations\Domain\OperationServiceProjection;
use Apollo\Reservations\Contracts\ArrivalRouteSync;
use Apollo\Reservations\Contracts\ArrivalRouteSyncConflict;
use Apollo\Reservations\Contracts\ArrivalRouteSyncRequest;
use Apollo\Reservations\Contracts\OperationalServiceInProgress;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\QueryException;
use Illuminate\Support\Str;

final readonly class PostgresArrivalRouteSync implements ArrivalRouteSync
{
    public function __construct(private ConnectionInterface $database) {}

    public function syncRoute(ArrivalRouteSyncRequest $request): void
    {
        if ($request->isCreate) {
            $this->ensureInitialServiceAndMission($request);

            return;
        }

        $serviceId = $this->database->table('apollo_operations_services')
            ->where('operator_id', $request->operatorId)
            ->where('route_id', $request->routeId)
            ->value('id');
        if ($serviceId === null) {
            // Backfill legacy routes created before Apollo\Operations was installed.
            $this->ensureInitialServiceAndMission($request);

            return;
        }

        if ($request->changedFields === []) {
            return;
        }

        $missionId = $this->database->table('apollo_operations_mission_services')
            ->where('operator_id', $request->operatorId)
            ->where('service_id', $serviceId)
            ->value('mission_id');
        if ($missionId === null) {
            return;
        }

        $mission = $this->database->table('apollo_operations_missions')
            ->where('operator_id', $request->operatorId)
            ->where('id', $missionId)
            ->lockForUpdate()
            ->first();
        if ($mission === null) {
            return;
        }

        if ($mission->execution_status === 'in_progress' || $mission->execution_status === 'completed') {
            throw new OperationalServiceInProgress('Operational service is already in progress or completed.');
        }

        $beforeState = [
            'planning_status'  => (string) $mission->planning_status,
            'execution_status' => (string) $mission->execution_status,
            'route_changed'    => (bool) $mission->route_changed,
            'assignment_kind'  => $mission->assignment_kind === null ? null : (string) $mission->assignment_kind,
            'supplier_id'      => $mission->supplier_id === null ? null : (string) $mission->supplier_id,
            'driver_name'      => $mission->driver_name === null ? null : (string) $mission->driver_name,
            'vehicle_label'    => $mission->vehicle_label === null ? null : (string) $mission->vehicle_label,
            'revision'         => (int) $mission->revision,
        ];
        // Unassigned missions must keep route_changed = false, yet advance revision to fence stale views.
        $nextRouteChanged = $mission->planning_status === 'assigned';
        $afterState = [
            ...$beforeState,
            'route_changed' => $nextRouteChanged,
            'revision'      => $beforeState['revision'] + 1,
        ];

        $this->translateUniqueConflict(function () use ($request, $missionId, $beforeState, $nextRouteChanged, $afterState): void {
            $this->database->table('apollo_operations_missions')
                ->where('operator_id', $request->operatorId)
                ->where('id', $missionId)
                ->where('revision', $beforeState['revision'])
                ->update([
                    'route_changed' => $nextRouteChanged,
                    'revision'      => $afterState['revision'],
                ]);

            $this->database->table('apollo_operations_mission_events')->insert([
                'operator_id'         => $request->operatorId,
                'operation_id'        => $request->operationId,
                'mission_id'          => $missionId,
                'event_type'          => 'route_changed',
                'actor_user_id'       => $request->actorUserId,
                'actor_membership_id' => $request->actorMembershipId,
                'fingerprint'         => $this->fingerprint($request, (string) $missionId, false),
                'reason'              => null,
                'changed_fields'      => json_encode($request->changedFields, JSON_THROW_ON_ERROR),
                'before'              => json_encode(OperationServiceProjection::eventState($beforeState), JSON_THROW_ON_ERROR),
                'after'               => json_encode(OperationServiceProjection::eventState($afterState), JSON_THROW_ON_ERROR),
                'occurred_at'         => $request->occurredAt,
            ]);
        });
    }

    private function ensureInitialServiceAndMission(ArrivalRouteSyncRequest $request): void
    {
        $existing = $this->database->table('apollo_operations_services')
            ->where('operator_id', $request->operatorId)
            ->where('route_id', $request->routeId)
            ->value('id');
        if ($existing !== null) {
            return;
        }

        $serviceId = (string) Str::uuid();
        $missionId = (string) Str::uuid();
        $initialMission = [
            'id'               => $missionId,
            'planning_status'  => 'unassigned',
            'execution_status' => 'pending',
            'route_changed'    => false,
            'assignment_kind'  => null,
            'supplier_id'      => null,
            'driver_name'      => null,
            'vehicle_label'    => null,
            'revision'         => 1,
        ];

        $this->translateUniqueConflict(function () use ($request, $serviceId, $missionId, $initialMission): void {
            $this->database->table('apollo_operations_services')->insert([
                'operator_id'    => $request->operatorId,
                'id'             => $serviceId,
                'route_id'       => $request->routeId,
                'reservation_id' => $request->reservationId,
                'branch_id'      => $request->branchId,
            ]);
            $this->database->table('apollo_operations_missions')->insert([
                'operator_id'      => $request->operatorId,
                'id'               => $missionId,
                'branch_id'        => $request->branchId,
                'planning_status'  => $initialMission['planning_status'],
                'execution_status' => $initialMission['execution_status'],
                'route_changed'    => $initialMission['route_changed'],
                'assignment_kind'  => null,
                'supplier_id'      => null,
                'driver_name'      => null,
                'vehicle_label'    => null,
                'revision'         => 1,
            ]);
            $this->database->table('apollo_operations_mission_services')->insert([
                'operator_id' => $request->operatorId,
                'mission_id'  => $missionId,
                'service_id'  => $serviceId,
                'position'    => 1,
            ]);
            $this->database->table('apollo_operations_mission_stops')->insert([
                [
                    'operator_id' => $request->operatorId,
                    'id'          => (string) Str::uuid(),
                    'mission_id'  => $missionId,
                    'service_id'  => $serviceId,
                    'position'    => 1,
                    'stop_type'   => 'pickup',
                ],
                [
                    'operator_id' => $request->operatorId,
                    'id'          => (string) Str::uuid(),
                    'mission_id'  => $missionId,
                    'service_id'  => $serviceId,
                    'position'    => 2,
                    'stop_type'   => 'dropoff',
                ],
            ]);
            $this->database->table('apollo_operations_mission_events')->insert([
                'operator_id'         => $request->operatorId,
                'operation_id'        => $request->operationId,
                'mission_id'          => $missionId,
                'event_type'          => 'mission_created',
                'actor_user_id'       => $request->actorUserId,
                'actor_membership_id' => $request->actorMembershipId,
                'fingerprint'         => $this->fingerprint($request, $missionId, true),
                'reason'              => null,
                'changed_fields'      => '[]',
                'before'              => null,
                'after'               => json_encode(OperationServiceProjection::eventState($initialMission), JSON_THROW_ON_ERROR),
                'occurred_at'         => $request->occurredAt,
            ]);
        });
    }

    /** @param callable(): void $write */
    private function translateUniqueConflict(callable $write): void
    {
        try {
            $write();
        } catch (QueryException $error) {
            if ($error->getCode() === '23505' || ($error->errorInfo[0] ?? null) === '23505') {
                throw new ArrivalRouteSyncConflict('Operational operation identifier conflict.');
            }
            throw $error;
        }
    }

    private function fingerprint(ArrivalRouteSyncRequest $request, string $missionId, bool $create): string
    {
        return hash('sha256', json_encode([
            'sync'           => $create ? 'create' : 'route_changed',
            'operation_id'   => $request->operationId,
            'reservation_id' => $request->reservationId,
            'route_id'       => $request->routeId,
            'mission_id'     => $missionId,
            'changed_fields' => $create ? [] : $request->changedFields,
        ], JSON_THROW_ON_ERROR));
    }
}
