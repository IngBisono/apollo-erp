<?php

declare(strict_types=1);

namespace Apollo\Operations\Infrastructure;

use Apollo\Operations\Domain\OperationServiceProjection;
use Apollo\Reservations\Contracts\OperationalServiceInProgress;
use Apollo\Reservations\Contracts\RouteSync;
use Apollo\Reservations\Contracts\RouteSyncConflict;
use Apollo\Reservations\Contracts\RouteSyncRequest;
use Apollo\Reservations\Contracts\RouteWithdrawalCause;
use Apollo\Reservations\Contracts\TransferRouteKind;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\QueryException;
use Illuminate\Support\Str;

final readonly class PostgresRouteSync implements RouteSync
{
    public function __construct(private ConnectionInterface $database) {}

    public function syncRoute(RouteSyncRequest $request): bool
    {
        try {
            return $this->synchronize($request);
        } catch (QueryException $error) {
            if ($error->getCode() === '23505' || ($error->errorInfo[0] ?? null) === '23505') {
                throw new RouteSyncConflict(previous: $error);
            }

            throw $error;
        }
    }

    private function synchronize(RouteSyncRequest $request): bool
    {
        $serviceId = $this->database->table('apollo_operations_services')
            ->where('operator_id', $request->operatorId)
            ->where('route_id', $request->routeId)
            ->value('id');
        if ($serviceId === null) {
            if ($request->withdrawal !== null) {
                return false;
            }
            // Backfill legacy routes created before Operations was installed.
            $this->createServiceAndMission($request);

            return true;
        }

        if ($request->isCreate) {
            throw new RouteSyncConflict;
        }
        if ($request->changedFields === [] && $request->withdrawal === null && ! $request->isReactivation) {
            return false;
        }

        $missionId = $this->database->table('apollo_operations_mission_services')
            ->where('operator_id', $request->operatorId)
            ->where('service_id', $serviceId)
            ->value('mission_id');
        if ($missionId === null) {
            return false;
        }

        $mission = $this->database->table('apollo_operations_missions')
            ->where('operator_id', $request->operatorId)
            ->where('id', $missionId)
            ->lockForUpdate()
            ->first();
        if ($mission === null) {
            return false;
        }

        $suspended = $mission->closed_cause === RouteWithdrawalCause::ReservationSuspended->value;
        if ($request->withdrawal !== null) {
            // Only a suspension may still turn into a definitive withdrawal.
            if ($mission->closed && (! $suspended || $request->withdrawal === RouteWithdrawalCause::ReservationSuspended)) {
                return false;
            }
        } elseif ($request->isReactivation ? ! $suspended : (bool) $mission->closed) {
            throw new RouteSyncConflict;
        }

        if ($mission->execution_status === 'in_progress' || $mission->execution_status === 'completed') {
            throw new OperationalServiceInProgress('Operational service is already in progress or completed.');
        }

        $beforeState = [
            'closed'           => (bool) $mission->closed,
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
        $changes = match (true) {
            $request->withdrawal !== null => ['closed' => true, 'route_changed' => false],
            $request->isReactivation      => [
                'closed'           => false,
                'planning_status'  => 'unassigned',
                'execution_status' => 'pending',
                'route_changed'    => false,
                'assignment_kind'  => null,
                'supplier_id'      => null,
                'driver_name'      => null,
                'vehicle_label'    => null,
            ],
            default => ['route_changed' => $mission->planning_status === 'assigned'],
        };
        $changes['revision'] = $beforeState['revision'] + 1;
        $afterState = [...$beforeState, ...$changes];

        $this->database->table('apollo_operations_missions')
            ->where('operator_id', $request->operatorId)
            ->where('id', $missionId)
            ->where('revision', $beforeState['revision'])
            ->update([
                ...$changes,
                'closed_cause'        => $request->withdrawal?->value,
                'closed_scheduled_at' => $request->withdrawal === null ? null : ($mission->closed_scheduled_at ?? $request->scheduledAt),
            ]);

        $eventType = $request->withdrawal->value ?? ($request->isReactivation ? 'reservation_reactivated' : 'route_changed');
        $this->database->table('apollo_operations_mission_events')->insert([
            'operator_id'         => $request->operatorId,
            'operation_id'        => $request->operationId,
            'mission_id'          => $missionId,
            'event_type'          => $eventType,
            'actor_user_id'       => $request->actorUserId,
            'actor_membership_id' => $request->actorMembershipId,
            'fingerprint'         => $this->fingerprint($request, (string) $missionId, $eventType),
            'reason'              => null,
            'changed_fields'      => json_encode($request->changedFields, JSON_THROW_ON_ERROR),
            'before'              => json_encode(OperationServiceProjection::eventState($beforeState), JSON_THROW_ON_ERROR),
            'after'               => json_encode(OperationServiceProjection::eventState($afterState), JSON_THROW_ON_ERROR),
            'occurred_at'         => $request->occurredAt,
        ]);

        return true;
    }

    private function createServiceAndMission(RouteSyncRequest $request): void
    {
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
            'fingerprint'         => $this->fingerprint($request, $missionId, 'mission_created'),
            'reason'              => null,
            'changed_fields'      => '[]',
            'before'              => null,
            'after'               => json_encode(OperationServiceProjection::eventState($initialMission), JSON_THROW_ON_ERROR),
            'occurred_at'         => $request->occurredAt,
        ]);
    }

    private function fingerprint(RouteSyncRequest $request, string $missionId, string $eventType): string
    {
        // Arrival syncs existed before the route kind was part of the contract.
        $kind = $request->kind === TransferRouteKind::Arrival ? [] : ['kind' => $request->kind->value];

        return hash('sha256', json_encode([
            'sync'           => $eventType === 'mission_created' ? 'create' : $eventType,
            'operation_id'   => $request->operationId,
            'reservation_id' => $request->reservationId,
            'route_id'       => $request->routeId,
            ...$kind,
            'mission_id'     => $missionId,
            'changed_fields' => $eventType === 'mission_created' ? [] : $request->changedFields,
        ], JSON_THROW_ON_ERROR));
    }
}
