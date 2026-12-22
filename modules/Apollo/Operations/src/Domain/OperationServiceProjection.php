<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

use DateTimeImmutable;

final class OperationServiceProjection
{
    /**
     * Builds the strict allowlisted operational projection with zero pricing, commercial terms or email fields.
     *
     * @param  array<string, mixed>  $route
     * @param  array{id: string, route_id: string, reservation_id: string, branch_id: ?string}  $service
     * @param  array{id: string, planning_status: string, execution_status: string, route_changed: bool, closed?: bool, closed_cause?: ?string, assignment_kind: ?string, supplier_id: ?string, driver_name: ?string, vehicle_label: ?string, revision: int}  $mission
     * @param  list<array{id: string, position: int, stop_type: string}>  $stops
     * @param  array<string, ?string>  $supplierNames
     * @return array<string, mixed>
     */
    public static function project(
        array $route,
        array $service,
        array $mission,
        array $stops,
        array $supplierNames,
        DateTimeImmutable $asOf,
    ): array {
        $scheduledAt = new DateTimeImmutable((string) $route['sort_instant']);
        $assignment = match ($mission['assignment_kind']) {
            'own' => [
                'kind'          => 'own',
                'driver_name'   => $mission['driver_name'],
                'vehicle_label' => $mission['vehicle_label'],
            ],
            'supplier' => [
                'kind'          => 'supplier',
                'supplier_id'   => $mission['supplier_id'],
                'supplier_name' => $supplierNames[(string) $mission['supplier_id']] ?? null,
                'driver_name'   => $mission['driver_name'],
                'vehicle_label' => $mission['vehicle_label'],
            ],
            default => null,
        };

        $projectedStops = array_map(static fn (array $stop): array => [
            'id'         => $stop['id'],
            'position'   => $stop['position'],
            'stop_type'  => $stop['stop_type'],
            'place_name' => $stop['stop_type'] === 'pickup' ? $route['origin_name'] : $route['destination_name'],
        ], $stops);

        return [
            'id'               => $service['id'],
            'mission_id'       => $mission['id'],
            'revision'         => $mission['revision'],
            'reservation_id'   => $service['reservation_id'],
            'route_id'         => $service['route_id'],
            'branch_id'        => $service['branch_id'],
            'code'             => $route['code'],
            'holder_name'      => $route['holder_name'],
            'lead_name'        => $route['lead_name'],
            'kind'             => $route['kind'],
            'adults'           => $route['adults'],
            'children'         => $route['children'],
            'infants'          => $route['infants'],
            'language'         => $route['language'],
            'phone'            => $route['phone'],
            'flight'           => $route['flight'],
            'mode'             => $route['mode'],
            'origin_name'      => $route['origin_name'],
            'destination_name' => $route['destination_name'],
            'scheduled_at'     => $route['scheduled_at'],
            'business_date'    => $route['business_date'],
            'public_notes'     => $route['public_notes'],
            'internal_notes'   => $route['internal_notes'],
            'planning_status'  => $mission['planning_status'],
            'execution_status' => $mission['execution_status'],
            'route_changed'    => $mission['route_changed'],
            'closed'           => $mission['closed'] ?? false,
            'closed_cause'     => $mission['closed_cause'] ?? null,
            'assignment'       => $assignment,
            'stops'            => $projectedStops,
            'attention'        => ($mission['closed'] ?? false) ? [] : AttentionEvaluator::derive($mission, $scheduledAt, $asOf),
            'as_of'            => OperationText::formatBusinessInstant($asOf),
        ];
    }

    /**
     * Builds the public-safe operational snapshot recorded in mission events (without customer PII or prices).
     *
     * @param  array{planning_status: string, execution_status: string, route_changed: bool, closed?: bool, assignment_kind: ?string, supplier_id: ?string, driver_name: ?string, vehicle_label: ?string, revision: int}  $mission
     * @return array<string, mixed>
     */
    public static function eventState(array $mission): array
    {
        $assignment = match ($mission['assignment_kind']) {
            'own' => [
                'kind'          => 'own',
                'driver_name'   => $mission['driver_name'],
                'vehicle_label' => $mission['vehicle_label'],
            ],
            'supplier' => [
                'kind'          => 'supplier',
                'supplier_id'   => $mission['supplier_id'],
                'driver_name'   => $mission['driver_name'],
                'vehicle_label' => $mission['vehicle_label'],
            ],
            default => null,
        };

        return [
            'planning_status'  => $mission['planning_status'],
            'execution_status' => $mission['execution_status'],
            'route_changed'    => $mission['route_changed'],
            'closed'           => $mission['closed'] ?? false,
            'assignment'       => $assignment,
            'revision'         => $mission['revision'],
        ];
    }

    /**
     * Enriches a recorded mission event state for display without modifying stored events.
     *
     * @param  array<string, mixed>|null  $state
     * @param  array<string, ?string>  $supplierNames
     * @return array<string, mixed>|null
     */
    public static function enrichEventState(?array $state, array $supplierNames): ?array
    {
        if ($state === null) {
            return null;
        }
        $assignment = $state['assignment'] ?? null;
        $state['closed'] ??= false;
        if (! is_array($assignment)) {
            return $state;
        }
        $supplierName = ($assignment['kind'] ?? null) === 'supplier'
            ? ($supplierNames[(string) $assignment['supplier_id']] ?? null)
            : null;

        return [
            ...$state,
            'assignment' => [
                ...$assignment,
                'supplier_name' => $supplierName,
            ],
        ];
    }
}
