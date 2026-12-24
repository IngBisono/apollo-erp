<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

use InvalidArgumentException;

final class MissionState
{
    public const PLANNING_STATUSES = ['unassigned', 'assigned'];

    public const EXECUTION_STATUSES = ['pending', 'in_progress', 'completed'];

    /**
     * @param  array{service_type?: string, planning_status: string, execution_status: string, route_changed: bool, assignment_kind: ?string, supplier_id: ?string, driver_name: ?string, vehicle_label: ?string, revision: int}  $mission
     * @return array{service_type?: string, planning_status: string, execution_status: string, route_changed: bool, assignment_kind: ?string, supplier_id: ?string, driver_name: ?string, vehicle_label: ?string, revision: int}
     */
    public static function applyAssignment(array $mission, AssignmentInput $assignment, ?string $reason): array
    {
        $execution = $mission['execution_status'];
        if ($execution === 'completed') {
            throw new OperationStateConflict('invalid_transition');
        }
        if (($mission['service_type'] ?? 'transfer') === 'excursion' && $assignment->kind === 'own') {
            throw new InvalidArgumentException('Excursion missions only admit supplier assignment.');
        }
        if ($assignment->isClear()) {
            if ($execution !== 'pending' || $mission['planning_status'] !== 'assigned') {
                throw new OperationStateConflict('invalid_transition');
            }

            return [
                ...$mission,
                'planning_status' => 'unassigned',
                'route_changed'   => false,
                'assignment_kind' => null,
                'supplier_id'     => null,
                'driver_name'     => null,
                'vehicle_label'   => null,
                'revision'        => $mission['revision'] + 1,
            ];
        }
        if ($execution === 'in_progress' && $reason === null) {
            throw new InvalidArgumentException('Reason is required when changing assignment in progress.');
        }

        return [
            ...$mission,
            'planning_status' => 'assigned',
            'route_changed'   => false,
            'assignment_kind' => $assignment->kind,
            'supplier_id'     => $assignment->supplierId,
            'driver_name'     => $assignment->driverName,
            'vehicle_label'   => $assignment->vehicleLabel,
            'revision'        => $mission['revision'] + 1,
        ];
    }

    /**
     * @param  array{planning_status: string, execution_status: string, route_changed: bool, assignment_kind: ?string, supplier_id: ?string, driver_name: ?string, vehicle_label: ?string, revision: int}  $mission
     * @return array{planning_status: string, execution_status: string, route_changed: bool, assignment_kind: ?string, supplier_id: ?string, driver_name: ?string, vehicle_label: ?string, revision: int}
     */
    public static function applyTransition(array $mission, string $targetStatus, ?string $reason): array
    {
        if (! in_array($targetStatus, self::EXECUTION_STATUSES, true)) {
            throw new InvalidArgumentException('Invalid execution status.');
        }
        $current = $mission['execution_status'];
        if ($current === 'pending' && $targetStatus === 'in_progress') {
            if ($mission['planning_status'] !== 'assigned' || $mission['route_changed']) {
                throw new OperationStateConflict('invalid_transition');
            }

            return [...$mission, 'execution_status' => 'in_progress', 'revision' => $mission['revision'] + 1];
        }
        if ($current === 'in_progress' && $targetStatus === 'completed') {
            return [...$mission, 'execution_status' => 'completed', 'revision' => $mission['revision'] + 1];
        }
        if (($current === 'in_progress' && $targetStatus === 'pending')
            || ($current === 'completed' && $targetStatus === 'in_progress')) {
            if ($reason === null) {
                throw new InvalidArgumentException('Correction transition requires a reason.');
            }

            return [...$mission, 'execution_status' => $targetStatus, 'revision' => $mission['revision'] + 1];
        }

        throw new OperationStateConflict('invalid_transition');
    }

    /**
     * @param  array{planning_status: string, execution_status: string, route_changed: bool, assignment_kind: ?string, supplier_id: ?string, driver_name: ?string, vehicle_label: ?string, revision: int}  $mission
     * @return array{planning_status: string, execution_status: string, route_changed: bool, assignment_kind: ?string, supplier_id: ?string, driver_name: ?string, vehicle_label: ?string, revision: int}
     */
    public static function applyRouteReview(array $mission): array
    {
        if (! $mission['route_changed']) {
            throw new OperationStateConflict('invalid_transition');
        }

        return [...$mission, 'route_changed' => false, 'revision' => $mission['revision'] + 1];
    }
}
