<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

use DateTimeImmutable;

final class OperationServiceProjection
{
    /**
     * Builds the strict allowlisted operational projection with zero pricing, commercial terms or email fields.
     *
     * @param  array<string, mixed>  $detail
     * @param  array{id: string, service_type?: string, route_id: ?string, reservation_id: ?string, branch_id: ?string, origin?: string, unplanned?: ?array<string, mixed>, regularization?: ?array<string, mixed>}  $service
     * @param  array{id: string, planning_status: string, execution_status: string, route_changed: bool, closed?: bool, closed_cause?: ?string, assignment_kind: ?string, supplier_id: ?string, driver_name: ?string, vehicle_label: ?string, driver_id?: ?string, vehicle_id?: ?string, no_show_evidence?: ?array<string, mixed>, revision: int}  $mission
     * @param  list<array{id: string, position: int, stop_type: string}>  $stops
     * @param  array<string, ?string>  $supplierNames
     * @param  array<string, string>  $placeNames  Places declared by unplanned services.
     * @return array<string, mixed>
     */
    public static function project(
        array $detail,
        array $service,
        array $mission,
        array $stops,
        array $supplierNames,
        DateTimeImmutable $asOf,
        bool $resourceConflict = false,
        array $placeNames = [],
    ): array {
        $scheduledAt = new DateTimeImmutable((string) $detail['sort_instant']);
        $assignment = match ($mission['assignment_kind']) {
            'own'      => self::ownAssignment($mission),
            'supplier' => [
                'kind'          => 'supplier',
                'supplier_id'   => $mission['supplier_id'],
                'supplier_name' => $supplierNames[(string) $mission['supplier_id']] ?? null,
                'driver_name'   => $mission['driver_name'],
                'vehicle_label' => $mission['vehicle_label'],
            ],
            default => null,
        };

        $unplanned = ($service['unplanned'] ?? null) === null
            ? null
            : UnplannedServiceProjection::project($service, $mission['execution_status'], $detail, $placeNames);
        $originName = $detail['origin_name'] ?? $placeNames[$detail['origin_id'] ?? ''] ?? null;
        $destinationName = $detail['destination_name'] ?? $placeNames[$detail['destination_id'] ?? ''] ?? null;

        $common = [
            'id'               => $service['id'],
            'origin'           => $service['origin'] ?? 'reservation',
            'mission_id'       => $mission['id'],
            'revision'         => $mission['revision'],
            'reservation_id'   => $service['reservation_id'],
            'branch_id'        => $service['branch_id'],
            'code'             => $detail['code'],
            'holder_name'      => $detail['holder_name'],
            'adults'           => $detail['adults'],
            'children'         => $detail['children'],
            'infants'          => $detail['infants'],
            'language'         => $detail['language'],
            'phone'            => $detail['phone'],
            'scheduled_at'     => $detail['scheduled_at'],
            'business_date'    => $detail['business_date'],
            'public_notes'     => $detail['public_notes'],
            'internal_notes'   => $detail['internal_notes'],
            'planning_status'  => $mission['planning_status'],
            'execution_status' => $mission['execution_status'],
            'route_changed'    => $mission['route_changed'],
            'closed'           => $mission['closed'] ?? false,
            'closed_cause'     => $mission['closed_cause'] ?? null,
            'assignment'       => $assignment,
            'no_show'          => $mission['execution_status'] === 'no_show' && is_array($mission['no_show_evidence'] ?? null)
                ? [
                    'arrived_at'       => $mission['no_show_evidence']['arrived_at'],
                    'wait_ended_at'    => $mission['no_show_evidence']['wait_ended_at'],
                    'wait_minutes'     => (int) $mission['no_show_evidence']['wait_minutes'],
                    'contact_attempts' => $mission['no_show_evidence']['contact_attempts'],
                    'reason'           => $mission['no_show_evidence']['reason'],
                    'recorded_at'      => $mission['no_show_evidence']['recorded_at'],
                ]
                : null,
            'attention'        => ($mission['closed'] ?? false) ? [] : AttentionEvaluator::derive($mission, $scheduledAt, $asOf, $resourceConflict,
                $unplanned !== null && in_array($unplanned['regularization']['status'], RegularizationState::UNRESOLVED, true)),
            'as_of'            => OperationText::formatBusinessInstant($asOf),
        ];

        if (($service['service_type'] ?? 'transfer') === 'excursion') {
            return [
                ...$common,
                'type'           => 'excursion',
                'excursion_id'   => $detail['excursion_id'],
                'excursion_name' => $detail['excursion_name'],
                'shift_id'       => $detail['shift_id'],
                'shift_name'     => $detail['shift_name'],
                'shift_time'     => $detail['shift_time'],
                'pickup'         => [
                    'lodging_id'   => $detail['lodging_id'],
                    'lodging_name' => $detail['lodging_name'],
                    'time'         => $detail['pickup_time'],
                    'location'     => $detail['pickup_location'],
                    'instructions' => $detail['pickup_instructions'],
                    'pending'      => $detail['pickup_pending'],
                ],
                'details' => $detail['details'],
            ];
        }

        $projectedStops = array_map(static fn (array $stop): array => [
            'id'         => $stop['id'],
            'position'   => $stop['position'],
            'stop_type'  => $stop['stop_type'],
            'place_name' => $stop['stop_type'] === 'pickup' ? $originName : $destinationName,
        ], $stops);

        return [
            ...$common,
            'type'             => 'transfer',
            'route_id'         => $service['route_id'],
            'lead_name'        => $detail['lead_name'],
            'kind'             => $detail['kind'],
            'flight'           => $detail['flight'],
            'mode'             => $detail['mode'],
            'origin_name'      => $originName,
            'destination_name' => $destinationName,
            'stops'            => $projectedStops,
            'unplanned'        => $unplanned,
        ];
    }

    /**
     * Builds the public-safe operational snapshot recorded in mission events (without customer PII or prices).
     *
     * @param  array{planning_status: string, execution_status: string, route_changed: bool, closed?: bool, assignment_kind: ?string, supplier_id: ?string, driver_name: ?string, vehicle_label: ?string, driver_id?: ?string, vehicle_id?: ?string, overlap_accepted?: bool, revision: int}  $mission
     * @return array<string, mixed>
     */
    public static function eventState(array $mission): array
    {
        $assignment = match ($mission['assignment_kind']) {
            'own'      => self::ownAssignment($mission),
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
            // Present only in the event that accepted a real overlap; it never says with which service.
            ...(($mission['overlap_accepted'] ?? false) ? ['overlap_accepted' => true] : []),
        ];
    }

    /**
     * Free-text assignments carry no identifiers, exactly as they were recorded before the fleet existed.
     *
     * @param  array<string, mixed>  $mission
     * @return array<string, mixed>
     */
    private static function ownAssignment(array $mission): array
    {
        return [
            'kind' => 'own',
            ...(($mission['driver_id'] ?? null) === null ? [] : [
                'driver_id'  => $mission['driver_id'],
                'vehicle_id' => $mission['vehicle_id'],
            ]),
            'driver_name'   => $mission['driver_name'],
            'vehicle_label' => $mission['vehicle_label'],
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
