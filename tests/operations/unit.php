<?php

declare(strict_types=1);

use Apollo\Operations\Domain\AssignmentInput;
use Apollo\Operations\Domain\AttentionEvaluator;
use Apollo\Operations\Domain\MissionState;
use Apollo\Operations\Domain\OperationServiceProjection;
use Apollo\Operations\Domain\OperationStateConflict;
use Apollo\Operations\Domain\OperationText;

require dirname(__DIR__).'/identity/support.php';
$loader->addPsr4('Apollo\\Operations\\', $root.'/modules/Apollo/Operations/src');

$id = '00000000-0000-4000-8000-000000000021';
$missionId = '00000000-0000-4000-8000-000000000022';
$supplierId = '00000000-0000-4000-8000-000000000023';

// Clock projection & midnight boundary in America/Santo_Domingo (-04:00).
$beforeMidnight = new DateTimeImmutable('2030-01-15T03:59:59Z');
$atMidnight = new DateTimeImmutable('2030-01-15T04:00:00Z');
check(OperationText::formatBusinessInstant($beforeMidnight) === '2030-01-14T23:59:59-04:00', '03:59:59Z projects to 23:59:59-04:00');
check(OperationText::formatBusinessInstant($atMidnight) === '2030-01-15T00:00:00-04:00', '04:00:00Z projects to 00:00:00-04:00');

// Exact 60-min, 120-min, overdue and midnight attention boundaries.
$baseMission = ['planning_status' => 'assigned', 'execution_status' => 'pending', 'route_changed' => false];
$scheduled = new DateTimeImmutable('2030-01-15T00:30:00-04:00'); // 04:30:00Z
check(AttentionEvaluator::derive($baseMission, $scheduled, new DateTimeImmutable('2030-01-14T23:30:00-04:00')) === ['next_60'],
    'Exact 60 minutes across midnight yields next_60');
check(AttentionEvaluator::derive($baseMission, $scheduled, new DateTimeImmutable('2030-01-14T23:29:59-04:00')) === ['next_120'],
    '60m+1s across midnight crosses into next_120');
check(AttentionEvaluator::derive($baseMission, $scheduled, new DateTimeImmutable('2030-01-14T22:30:00-04:00')) === ['next_120'],
    'Exact 120 minutes yields next_120');
check(AttentionEvaluator::derive($baseMission, $scheduled, new DateTimeImmutable('2030-01-14T22:29:59-04:00')) === [],
    '120m+1s has no timing attention flag');
check(AttentionEvaluator::derive($baseMission, $scheduled, $scheduled) === ['next_60'],
    'Exact scheduled instant (0s diff) is next_60, not overdue');
check(AttentionEvaluator::derive($baseMission, $scheduled, $scheduled->modify('+1 second')) === ['overdue'],
    '1 second past scheduled while pending is overdue');
check(AttentionEvaluator::derive(['planning_status' => 'unassigned', 'execution_status' => 'pending', 'route_changed' => false], $scheduled, $scheduled->modify('+1 second'))
    === ['unassigned', 'overdue'], 'Unassigned and overdue combine');
check(AttentionEvaluator::derive(['planning_status' => 'assigned', 'execution_status' => 'in_progress', 'route_changed' => false], $scheduled, $scheduled->modify('+1 hour'))
    === [], 'In-progress services do not emit overdue');

// Assignment input checks.
$own = AssignmentInput::own('  Juan   Pérez  ', 'Hyundai   H1');
check($own->driverName === 'Juan Pérez' && $own->vehicleLabel === 'Hyundai H1', 'Own assignment normalizes spaces');
$supplier = AssignmentInput::supplier($supplierId, null, 'Coach');
check($supplier->supplierId === $supplierId && $supplier->driverName === null && $supplier->vehicleLabel === 'Coach', 'Supplier assignment permits optional driver/vehicle');
fails(fn () => AssignmentInput::own("Bad\u{0085}", 'Van'), InvalidArgumentException::class);
fails(fn () => AssignmentInput::own('   ', 'Van'), InvalidArgumentException::class);
fails(fn () => AssignmentInput::supplier('not-a-uuid', null, null), InvalidArgumentException::class);

// State machine invariants.
$unassigned = [
    'planning_status'  => 'unassigned',
    'execution_status' => 'pending',
    'route_changed'    => false,
    'assignment_kind'  => null,
    'supplier_id'      => null,
    'driver_name'      => null,
    'vehicle_label'    => null,
    'revision'         => 1,
];
fails(fn () => MissionState::applyTransition($unassigned, 'in_progress', null), OperationStateConflict::class);
fails(fn () => MissionState::applyAssignment($unassigned, AssignmentInput::clear(), null), OperationStateConflict::class);
fails(fn () => MissionState::applyRouteReview($unassigned), OperationStateConflict::class);

$assigned = MissionState::applyAssignment($unassigned, $own, null);
check($assigned['planning_status'] === 'assigned' && $assigned['revision'] === 2, 'Assignment sets assigned and increments revision');

$routeDirty = [...$assigned, 'route_changed' => true, 'revision' => 3];
fails(fn () => MissionState::applyTransition($routeDirty, 'in_progress', null), OperationStateConflict::class);
$reviewed = MissionState::applyRouteReview($routeDirty);
check($reviewed['route_changed'] === false && $reviewed['driver_name'] === 'Juan Pérez' && $reviewed['revision'] === 4, 'Route review clears flag preserving assignment');

$inProgress = MissionState::applyTransition($reviewed, 'in_progress', null);
check($inProgress['execution_status'] === 'in_progress' && $inProgress['revision'] === 5, 'Pending assigned mission enters in_progress');
fails(fn () => MissionState::applyAssignment($inProgress, $supplier, null), InvalidArgumentException::class);
fails(fn () => MissionState::applyAssignment($inProgress, AssignmentInput::clear(), 'Try unassign'), OperationStateConflict::class);
$reassignedInProgress = MissionState::applyAssignment($inProgress, $supplier, 'Cambio de unidad por avería');
check($reassignedInProgress['assignment_kind'] === 'supplier' && $reassignedInProgress['revision'] === 6, 'In-progress reassignment with reason succeeds');

fails(fn () => MissionState::applyTransition($reassignedInProgress, 'pending', null), InvalidArgumentException::class);
$correctedPending = MissionState::applyTransition($reassignedInProgress, 'pending', 'Salida pospuesta por aerolínea');
check($correctedPending['execution_status'] === 'pending' && $correctedPending['revision'] === 7, 'Correction in_progress->pending requires reason');

$backInProgress = MissionState::applyTransition($correctedPending, 'in_progress', null);
$completed = MissionState::applyTransition($backInProgress, 'completed', null);
fails(fn () => MissionState::applyAssignment($completed, $own, 'Late change'), OperationStateConflict::class);
fails(fn () => MissionState::applyTransition($completed, 'pending', 'Skip'), OperationStateConflict::class);
fails(fn () => MissionState::applyTransition($completed, 'in_progress', null), InvalidArgumentException::class);
$reopened = MissionState::applyTransition($completed, 'in_progress', 'Corrección de cierre');
check($reopened['execution_status'] === 'in_progress', 'Correction completed->in_progress requires reason');

// Projection allowlist & pricing exclusion.
$projected = OperationServiceProjection::project(
    [
        'reservation_id'   => $id,
        'route_id'         => $id,
        'branch_id'        => 'branch-a',
        'code'             => 'R-000009',
        'holder_name'      => 'María Gómez',
        'kind'             => 'arrival',
        'lead_name'        => 'Encargada de ruta',
        'adults'           => 2,
        'children'         => 1,
        'infants'          => 0,
        'language'         => 'es',
        'phone'            => '809-555-0100',
        'flight'           => 'DL412',
        'mode'             => 'private',
        'origin_name'      => 'PUJ Airport',
        'destination_name' => 'Hotel Sol',
        'scheduled_at'     => '2030-01-15T00:30:00-04:00',
        'sort_instant'     => '2030-01-15T04:30:00.000000Z',
        'business_date'    => '2030-01-15',
        'public_notes'     => 'Cartel VIP',
        'internal_notes'   => 'Nota operativa interna',
        'email'            => 'forbidden-email@example.invalid',
        'total'            => '99.99',
        'rate'             => ['amount' => '99.99'],
    ],
    ['id' => $id, 'route_id' => $id, 'reservation_id' => $id, 'branch_id' => 'branch-a'],
    ['id' => $missionId, ...$reassignedInProgress],
    [
        ['id' => $id, 'position' => 1, 'stop_type' => 'pickup'],
        ['id' => $supplierId, 'position' => 2, 'stop_type' => 'dropoff'],
    ],
    [$supplierId => 'Transporte Caribe'],
    new DateTimeImmutable('2030-01-15T00:00:00-04:00'),
);
$json = json_encode($projected, JSON_THROW_ON_ERROR);
check(! str_contains($json, '99.99') && ! str_contains($json, 'forbidden-email@example.invalid'), 'Projection excludes pricing and email even if present in source map');
check(array_keys($projected) === [
    'id', 'mission_id', 'revision', 'reservation_id', 'route_id', 'branch_id', 'code', 'holder_name', 'lead_name', 'kind',
    'adults', 'children', 'infants', 'language', 'phone', 'flight', 'mode', 'origin_name',
    'destination_name', 'scheduled_at', 'business_date', 'public_notes', 'internal_notes',
    'planning_status', 'execution_status', 'route_changed', 'closed', 'closed_cause', 'assignment', 'stops', 'attention', 'as_of',
], 'Projection key set is exact');

// History event enrichment: resolved supplier, own fleet (null) and unresolvable supplier (null).
check(OperationServiceProjection::enrichEventState(null, [$supplierId => 'Transporte Caribe']) === null, 'Null event before stays null');
$ownState = OperationServiceProjection::eventState($assigned);
$enrichedOwn = OperationServiceProjection::enrichEventState($ownState, [$supplierId => 'Transporte Caribe']);
check(array_key_exists('supplier_name', $enrichedOwn['assignment']) && $enrichedOwn['assignment']['supplier_name'] === null,
    'Own event assignment includes null supplier_name');
$supState = OperationServiceProjection::eventState($reassignedInProgress);
$enrichedResolved = OperationServiceProjection::enrichEventState($supState, [$supplierId => 'Transporte Caribe']);
check($enrichedResolved['assignment']['supplier_name'] === 'Transporte Caribe', 'Resolved supplier event exposes current supplier_name');
$enrichedMissing = OperationServiceProjection::enrichEventState($supState, []);
check(array_key_exists('supplier_name', $enrichedMissing['assignment']) && $enrichedMissing['assignment']['supplier_name'] === null,
    'Unresolvable supplier event falls back to null supplier_name');

echo "Apollo operations domain verified\n";
