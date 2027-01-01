<?php

declare(strict_types=1);

namespace Apollo\Operations\Infrastructure;

use Apollo\Operations\Application\CommittedCosts;
use Apollo\Operations\Application\OperationConflict;
use Apollo\Operations\Domain\OperationServiceProjection;
use Apollo\Reservations\Contracts\OperationalServiceInProgress;
use Apollo\Reservations\Contracts\RouteSync;
use Apollo\Reservations\Contracts\RouteSyncConflict;
use Apollo\Reservations\Contracts\RouteSyncRequest;
use Apollo\Reservations\Contracts\RouteWithdrawalCause;
use Apollo\Reservations\Contracts\SupplierRateReasonRequired;
use Apollo\Reservations\Contracts\TransferRouteKind;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\QueryException;
use Illuminate\Support\Str;
use stdClass;

final readonly class PostgresRouteSync implements RouteSync
{
    public function __construct(private ConnectionInterface $database, private CommittedCosts $costs) {}

    public function syncRoute(RouteSyncRequest $request): bool
    {
        try {
            return $this->synchronize($request);
        } catch (OperationConflict $conflict) {
            if ($conflict->errorCode === 'supplier_rate_reason_required') {
                throw new SupplierRateReasonRequired(previous: $conflict);
            }

            throw $conflict;
        } catch (QueryException $error) {
            if ($error->getCode() === '23505' || ($error->errorInfo[0] ?? null) === '23505') {
                throw new RouteSyncConflict(previous: $error);
            }

            throw $error;
        }
    }

    private function synchronize(RouteSyncRequest $request): bool
    {
        $services = $this->database->table('apollo_operations_services')
            ->where('operator_id', $request->operatorId);
        $serviceId = $request->serviceType === 'excursion'
            ? $services->where('service_type', 'excursion')->where('reservation_id', $request->reservationId)->value('id')
            : $services->where('route_id', $request->routeId)->value('id');
        if ($serviceId === null) {
            if ($request->withdrawal !== null) {
                return false;
            }
            // Backfill legacy routes and excursions created before this Operations support existed.
            $this->createServiceAndMission($request);

            return true;
        }

        if ($request->isCreate) {
            throw new RouteSyncConflict;
        }
        if ($request->changedFields === [] && $request->withdrawal === null && ! $request->isReactivation) {
            $this->followSale($request, (string) $serviceId);

            return false;
        }

        $mission = $this->lockMission($request->operatorId, (string) $serviceId);
        // Read only once the route mission is held: linking an unplanned service withdraws it under the same lock.
        $unplannedServiceId = $this->database->table('apollo_operations_regularizations')
            ->where('operator_id', $request->operatorId)
            ->where('linked_service_id', $serviceId)
            ->value('service_id');
        if ($unplannedServiceId !== null) {
            $mission = $this->lockMission($request->operatorId, (string) $unplannedServiceId);
        }
        if ($mission === null) {
            return false;
        }
        $missionId = (string) $mission->id;

        $suspended = $mission->closed_cause === RouteWithdrawalCause::ReservationSuspended->value;
        if ($request->withdrawal !== null) {
            // Only a suspension may still turn into a definitive withdrawal.
            if ($mission->closed && (! $suspended || $request->withdrawal === RouteWithdrawalCause::ReservationSuspended)) {
                return false;
            }
        } elseif ($request->isReactivation ? ! $suspended : (bool) $mission->closed) {
            throw new RouteSyncConflict;
        }

        if (in_array($mission->execution_status, ['in_progress', 'completed', 'no_show'], true)) {
            throw new OperationalServiceInProgress('Operational service is already in progress, completed, or marked as no-show.');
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
            'driver_id'        => $mission->driver_id === null ? null : (string) $mission->driver_id,
            'vehicle_id'       => $mission->vehicle_id === null ? null : (string) $mission->vehicle_id,
            'revision'         => (int) $mission->revision,
        ];
        // Unassigned missions must keep route_changed = false, yet advance revision to fence stale views.
        // An unassigned excursion mission takes a newly chosen supplier; an assigned one flags review without overwriting.
        $changes = match (true) {
            $request->withdrawal !== null => ['closed' => true, 'route_changed' => false],
            $request->isReactivation      => [
                'closed' => false,
                ...$this->initialAssignmentState($request),
                'execution_status' => 'pending',
                'route_changed'    => false,
            ],
            $mission->planning_status === 'unassigned'
                && $request->serviceType === 'excursion'
                && $request->supplierId !== null
                && in_array('supplier', $request->changedFields, true) => [
                    'planning_status' => 'assigned',
                    'route_changed'   => false,
                    'assignment_kind' => 'supplier',
                    'supplier_id'     => $request->supplierId,
                    'driver_name'     => null,
                    'vehicle_label'   => null,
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
            'fingerprint'         => $this->fingerprint($request, $missionId, $eventType),
            'reason'              => null,
            'changed_fields'      => json_encode($request->changedFields, JSON_THROW_ON_ERROR),
            'before'              => json_encode(OperationServiceProjection::eventState($beforeState), JSON_THROW_ON_ERROR),
            'after'               => json_encode(OperationServiceProjection::eventState($afterState), JSON_THROW_ON_ERROR),
            'occurred_at'         => $request->occurredAt,
        ]);
        $this->costs->follow($request->operatorId, $missionId, assigned: $request->supplierChosen && isset($changes['supplier_id']), assignmentReason: $request->supplierReason);

        return true;
    }

    /** The units of an excursion belong to its sale: they change what its supplier performs, but not the mission. */
    private function followSale(RouteSyncRequest $request, string $serviceId): void
    {
        $mission = $request->serviceType === 'excursion' ? $this->lockMission($request->operatorId, $serviceId) : null;
        if ($mission !== null && ! $mission->closed && $mission->execution_status === 'pending') {
            $this->costs->follow($request->operatorId, (string) $mission->id, author: [
                'operation_id'        => $request->operationId,
                'actor_user_id'       => $request->actorUserId,
                'actor_membership_id' => $request->actorMembershipId,
                'committed_at'        => $request->occurredAt,
            ]);
        }
    }

    private function lockMission(string $operator, string $serviceId): ?stdClass
    {
        $missionId = $this->database->table('apollo_operations_mission_services')
            ->where('operator_id', $operator)
            ->where('service_id', $serviceId)
            ->value('mission_id');

        return $missionId === null ? null : $this->database->table('apollo_operations_missions')
            ->where('operator_id', $operator)
            ->where('id', $missionId)
            ->lockForUpdate()
            ->first();
    }

    private function createServiceAndMission(RouteSyncRequest $request): void
    {
        $serviceId = (string) Str::uuid();
        $missionId = (string) Str::uuid();
        $initialMission = [
            'id' => $missionId,
            ...$this->initialAssignmentState($request),
            'execution_status' => 'pending',
            'route_changed'    => false,
            'revision'         => 1,
        ];

        $this->database->table('apollo_operations_services')->insert([
            'operator_id'    => $request->operatorId,
            'id'             => $serviceId,
            'service_type'   => $request->serviceType,
            'route_id'       => $request->routeId,
            'reservation_id' => $request->reservationId,
            'branch_id'      => $request->branchId,
        ]);
        $this->database->table('apollo_operations_missions')->insert([
            'operator_id'      => $request->operatorId,
            'id'               => $missionId,
            'service_type'     => $request->serviceType,
            'branch_id'        => $request->branchId,
            'planning_status'  => $initialMission['planning_status'],
            'execution_status' => $initialMission['execution_status'],
            'route_changed'    => $initialMission['route_changed'],
            'assignment_kind'  => $initialMission['assignment_kind'],
            'supplier_id'      => $initialMission['supplier_id'],
            'driver_name'      => $initialMission['driver_name'],
            'vehicle_label'    => $initialMission['vehicle_label'],
            'revision'         => 1,
        ]);
        $this->database->table('apollo_operations_mission_services')->insert([
            'operator_id' => $request->operatorId,
            'mission_id'  => $missionId,
            'service_id'  => $serviceId,
            'position'    => 1,
        ]);
        if ($request->serviceType === 'transfer') {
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
        }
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
        $this->costs->follow($request->operatorId, $missionId, assigned: $request->supplierChosen, assignmentReason: $request->supplierReason);
    }

    /** @return array{planning_status: string, assignment_kind: ?string, supplier_id: ?string, driver_name: null, vehicle_label: null, driver_id: null, vehicle_id: null} */
    private function initialAssignmentState(RouteSyncRequest $request): array
    {
        if ($request->serviceType === 'excursion' && $request->supplierId !== null) {
            return [
                'planning_status' => 'assigned',
                'assignment_kind' => 'supplier',
                'supplier_id'     => $request->supplierId,
                'driver_name'     => null,
                'vehicle_label'   => null,
                'driver_id'       => null,
                'vehicle_id'      => null,
            ];
        }

        return [
            'planning_status' => 'unassigned',
            'assignment_kind' => null,
            'supplier_id'     => null,
            'driver_name'     => null,
            'vehicle_label'   => null,
            'driver_id'       => null,
            'vehicle_id'      => null,
        ];
    }

    private function fingerprint(RouteSyncRequest $request, string $missionId, string $eventType): string
    {
        if ($request->serviceType === 'excursion') {
            return hash('sha256', json_encode([
                'sync'           => $eventType === 'mission_created' ? 'create' : $eventType,
                'service_type'   => 'excursion',
                'operation_id'   => $request->operationId,
                'reservation_id' => $request->reservationId,
                'supplier_id'    => $request->supplierId,
                'mission_id'     => $missionId,
                'changed_fields' => $eventType === 'mission_created' ? [] : $request->changedFields,
            ], JSON_THROW_ON_ERROR));
        }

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
