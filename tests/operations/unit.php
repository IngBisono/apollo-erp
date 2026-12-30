<?php

declare(strict_types=1);

use Apollo\Operations\Domain\AssignmentInput;
use Apollo\Operations\Domain\AttentionEvaluator;
use Apollo\Operations\Domain\DriverInput;
use Apollo\Operations\Domain\DriverProjection;
use Apollo\Operations\Domain\MissionState;
use Apollo\Operations\Domain\NoShowInput;
use Apollo\Operations\Domain\OperationServiceProjection;
use Apollo\Operations\Domain\OperationStateConflict;
use Apollo\Operations\Domain\OperationText;
use Apollo\Operations\Domain\RegularizationState;
use Apollo\Operations\Domain\ResourceEligibility;
use Apollo\Operations\Domain\ServiceCost;
use Apollo\Operations\Domain\ServiceIndicators;
use Apollo\Operations\Domain\ServicePriority;
use Apollo\Operations\Domain\UnplannedOrigin;
use Apollo\Operations\Domain\UnplannedServiceInput;
use Apollo\Operations\Domain\UnplannedServicePolicy;
use Apollo\Operations\Domain\UnplannedServiceProjection;
use Apollo\Operations\Domain\VehicleInput;

require dirname(__DIR__).'/identity/support.php';
$loader->addPsr4('Apollo\\Operations\\', $root.'/modules/Apollo/Operations/src');
$loader->addPsr4('Apollo\\Reservations\\', $root.'/modules/Apollo/Reservations/src');

use Apollo\Reservations\Contracts\RouteSyncRequest;
use Apollo\Reservations\Contracts\RouteWithdrawalCause;
use Apollo\Reservations\Contracts\TransferRouteKind;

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
check(AttentionEvaluator::derive(['planning_status' => 'assigned', 'execution_status' => 'no_show', 'route_changed' => false], $scheduled, $scheduled->modify('+1 hour'))
    === [], 'No-show services do not emit overdue or timing flags');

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

// No-show state machine transitions and guards.
$noShowEvidenceSample = [
    'arrived_at'       => '2030-01-15T00:25:00-04:00',
    'wait_ended_at'    => '2030-01-15T00:45:00-04:00',
    'wait_minutes'     => 20,
    'contact_attempts' => [
        ['channel' => 'phone', 'attempted_at' => '2030-01-15T00:30:00-04:00', 'result' => 'no_answer'],
    ],
    'reason'      => 'Pasajero no se presentó',
    'recorded_at' => '2030-01-15T00:46:00-04:00',
];
fails(fn () => MissionState::applyNoShow($unassigned, $noShowEvidenceSample), OperationStateConflict::class);
fails(fn () => MissionState::applyNoShow($routeDirty, $noShowEvidenceSample), OperationStateConflict::class);
fails(fn () => MissionState::applyNoShow($completed, $noShowEvidenceSample), OperationStateConflict::class);
fails(fn () => MissionState::applyTransition($assigned, 'no_show', 'Direct transition rejected'), InvalidArgumentException::class);

$noShowFromPending = MissionState::applyNoShow($assigned, $noShowEvidenceSample);
check($noShowFromPending['execution_status'] === 'no_show'
    && $noShowFromPending['no_show_evidence'] === $noShowEvidenceSample
    && $noShowFromPending['revision'] === $assigned['revision'] + 1,
    'Assigned pending mission without route_changed transitions to no_show');
fails(fn () => MissionState::applyNoShow($noShowFromPending, $noShowEvidenceSample), OperationStateConflict::class);
fails(fn () => MissionState::applyAssignment($noShowFromPending, $supplier, 'Reassign blocked'), OperationStateConflict::class);
fails(fn () => MissionState::applyTransition($noShowFromPending, 'completed', 'Cannot complete no-show'), OperationStateConflict::class);
fails(fn () => MissionState::applyTransition($noShowFromPending, 'pending', null), InvalidArgumentException::class);
fails(fn () => MissionState::applyTransition($noShowFromPending, 'in_progress', null), InvalidArgumentException::class);

$correctedFromNoShowPending = MissionState::applyTransition($noShowFromPending, 'pending', 'Cliente reubicado por despacho');
check($correctedFromNoShowPending['execution_status'] === 'pending' && $correctedFromNoShowPending['no_show_evidence'] === null,
    'Correction no_show->pending clears active evidence');
$noShowFromInProgress = MissionState::applyNoShow($inProgress, $noShowEvidenceSample);
check($noShowFromInProgress['execution_status'] === 'no_show', 'In-progress mission transitions to no_show');
$correctedFromNoShowInProgress = MissionState::applyTransition($noShowFromInProgress, 'in_progress', 'Chofer ubicó al pasajero');
check($correctedFromNoShowInProgress['execution_status'] === 'in_progress' && $correctedFromNoShowInProgress['no_show_evidence'] === null,
    'Correction no_show->in_progress clears active evidence');

// NoShowInput validation: temporal coherence, non-future, service window, bounds and enums.
$svcScheduled = new DateTimeImmutable('2030-01-15T14:00:00-04:00');
$svcNow = new DateTimeImmutable('2030-01-15T15:00:00-04:00');
$validNoShow = NoShowInput::create(
    '2030-01-15T14:00:00-04:00',
    '2030-01-15T14:25:00-04:00',
    [
        ['channel' => 'phone', 'attempted_at' => '2030-01-15T08:00:00-04:00', 'result' => 'no_answer'],
        ['channel' => 'agency', 'attempted_at' => '2030-01-15T14:55:00-04:00', 'result' => 'contacted'],
    ],
    '  Sin respuesta en aeropuerto  ',
);
$validNoShow->validateAgainstService($svcScheduled, $svcNow);
check($validNoShow->waitMinutes === 25 && $validNoShow->reason === 'Sin respuesta en aeropuerto', 'Valid NoShowInput computes wait minutes, trims reason, and accepts contacts before arrival or after wait end within service window');
$zeroWaitNoShow = NoShowInput::create(
    '2030-01-15T14:00:00-04:00',
    '2030-01-15T14:00:00-04:00',
    [['channel' => 'in_person', 'attempted_at' => '2030-01-15T14:00:00-04:00', 'result' => 'unreachable']],
    'No había mínimo de espera',
);
$zeroWaitNoShow->validateAgainstService($svcScheduled, $svcNow);
check($zeroWaitNoShow->waitMinutes === 0, 'Zero-minute wait is allowed when no minimum wait policy exists');

fails(fn () => NoShowInput::create('2030-01-15T14:10:00-04:00', '2030-01-15T14:05:00-04:00', [['channel' => 'phone', 'attempted_at' => '2030-01-15T14:05:00-04:00', 'result' => 'no_answer']], 'Motivo'), InvalidArgumentException::class);
fails(fn () => NoShowInput::create('2030-01-15T14:00:00-04:00', '2030-01-15T14:20:00-04:00', [], 'Motivo'), InvalidArgumentException::class);
fails(fn () => NoShowInput::create('2030-01-15T14:00:00-04:00', '2030-01-15T14:20:00-04:00', array_fill(0, 11, ['channel' => 'phone', 'attempted_at' => '2030-01-15T14:10:00-04:00', 'result' => 'no_answer']), 'Motivo'), InvalidArgumentException::class);
fails(fn () => NoShowInput::create('2030-01-15T14:00:00-04:00', '2030-01-15T14:20:00-04:00', [['channel' => 'sms', 'attempted_at' => '2030-01-15T14:10:00-04:00', 'result' => 'no_answer']], 'Motivo'), InvalidArgumentException::class);
fails(fn () => NoShowInput::create('2030-01-15T14:00:00-04:00', '2030-01-15T14:20:00-04:00', [['channel' => 'phone', 'attempted_at' => '2030-01-15T14:10:00-04:00', 'result' => 'passenger_cancelled']], 'Motivo'), InvalidArgumentException::class);
fails(fn () => NoShowInput::create('2030-01-15T14:00:00-04:00', '2030-01-15T14:20:00-04:00', [['channel' => 'phone', 'attempted_at' => '2030-01-15T14:10:00-04:00', 'result' => 'no_answer']], '   '), InvalidArgumentException::class);
fails(fn () => NoShowInput::create('2030-01-15T14:00:00-04:00', '2030-01-15T14:20:00-04:00', [['channel' => 'phone', 'attempted_at' => '2030-01-15T14:10:00-04:00', 'result' => 'no_answer']], str_repeat('a', 501)), InvalidArgumentException::class);

fails(fn () => NoShowInput::create('2030-01-15T15:01:00-04:00', '2030-01-15T15:02:00-04:00', [['channel' => 'phone', 'attempted_at' => '2030-01-15T15:01:30-04:00', 'result' => 'no_answer']], 'Futuro')->validateAgainstService($svcScheduled, $svcNow), InvalidArgumentException::class);
fails(fn () => NoShowInput::create('2030-01-15T07:59:59-04:00', '2030-01-15T08:10:00-04:00', [['channel' => 'phone', 'attempted_at' => '2030-01-15T08:05:00-04:00', 'result' => 'no_answer']], 'Muy temprano')->validateAgainstService($svcScheduled, $svcNow), InvalidArgumentException::class);
fails(fn () => NoShowInput::create('2030-01-16T14:00:01-04:00', '2030-01-16T14:05:00-04:00', [['channel' => 'phone', 'attempted_at' => '2030-01-16T14:02:00-04:00', 'result' => 'no_answer']], 'Fuera de ventana')->validateAgainstService($svcScheduled, new DateTimeImmutable('2030-01-16T15:00:00-04:00')), InvalidArgumentException::class);
fails(fn () => NoShowInput::create('2030-01-15T14:00:00-04:00', '2030-01-15T14:20:00-04:00', [['channel' => 'phone', 'attempted_at' => '2030-01-15T15:00:01-04:00', 'result' => 'no_answer']], 'Contacto futuro')->validateAgainstService($svcScheduled, $svcNow), InvalidArgumentException::class);
fails(fn () => NoShowInput::create('2030-01-15T14:00:00-04:00', '2030-01-15T14:20:00-04:00', [['channel' => 'phone', 'attempted_at' => '2030-01-15T07:59:59-04:00', 'result' => 'no_answer']], 'Contacto muy temprano')->validateAgainstService($svcScheduled, $svcNow), InvalidArgumentException::class);
fails(fn () => NoShowInput::create('2030-01-15T14:00:00-04:00', '2030-01-15T14:20:00-04:00', [['channel' => 'phone', 'attempted_at' => '2030-01-16T14:00:01-04:00', 'result' => 'no_answer']], 'Contacto tras +24h')->validateAgainstService($svcScheduled, new DateTimeImmutable('2030-01-16T15:00:00-04:00')), InvalidArgumentException::class);
NoShowInput::create('2030-01-15T14:00:00-04:00', '2030-01-15T14:20:00-04:00', [['channel' => 'agency', 'attempted_at' => '2030-01-16T14:00:00-04:00', 'result' => 'contacted']], 'Respuesta exacta a +24h')->validateAgainstService($svcScheduled, new DateTimeImmutable('2030-01-16T15:00:00-04:00'));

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
    [],
);
$json = json_encode($projected, JSON_THROW_ON_ERROR);
check(! str_contains($json, '99.99') && ! str_contains($json, 'forbidden-email@example.invalid'), 'Projection excludes pricing and email even if present in source map');
check($projected['type'] === 'transfer' && array_keys($projected) === [
    'id', 'origin', 'mission_id', 'revision', 'reservation_id', 'branch_id', 'code', 'holder_name',
    'adults', 'children', 'infants', 'language', 'phone', 'scheduled_at', 'business_date',
    'public_notes', 'internal_notes', 'planning_status', 'execution_status', 'route_changed',
    'closed', 'closed_cause', 'assignment', 'no_show', 'attention', 'as_of', 'type', 'route_id', 'lead_name',
    'kind', 'flight', 'mode', 'origin_name', 'destination_name', 'stops', 'unplanned',
], 'Transfer projection key set is exact');

// Excursion mission rejects own fleet and projects product, shift, pickup and supplier without pricing/email.
$excursionMission = ['service_type' => 'excursion', ...$unassigned];
fails(fn () => MissionState::applyAssignment($excursionMission, $own, null), InvalidArgumentException::class);
$excursionAssigned = MissionState::applyAssignment($excursionMission, $supplier, null);
check($excursionAssigned['assignment_kind'] === 'supplier' && $excursionAssigned['planning_status'] === 'assigned',
    'Excursion mission accepts supplier assignment');

$projectedExcursion = OperationServiceProjection::project(
    [
        'reservation_id'      => $id,
        'branch_id'           => 'branch-a',
        'code'                => 'R-000010',
        'holder_name'         => 'Carlos Mora',
        'adults'              => 2,
        'children'            => 0,
        'infants'             => 1,
        'language'            => 'es',
        'phone'               => '809-555-0199',
        'excursion_id'        => $id,
        'excursion_name'      => 'Isla Saona',
        'shift_id'            => $missionId,
        'shift_name'          => 'Mañana',
        'shift_time'          => '08:00',
        'lodging_id'          => $supplierId,
        'lodging_name'        => 'Hotel Sol',
        'pickup_time'         => '07:15',
        'pickup_location'     => 'Lobby',
        'pickup_instructions' => 'Estar 10 min antes',
        'pickup_pending'      => false,
        'details'             => 'Sin alérgicos',
        'scheduled_at'        => '2030-01-15T07:15:00-04:00',
        'sort_instant'        => '2030-01-15T11:15:00.000000Z',
        'business_date'       => '2030-01-15',
        'public_notes'        => 'Public note',
        'internal_notes'      => 'Internal note',
        'email'               => 'forbidden-email@example.invalid',
        'total'               => '150.00',
    ],
    ['id' => $id, 'service_type' => 'excursion', 'route_id' => null, 'reservation_id' => $id, 'branch_id' => 'branch-a'],
    ['id' => $missionId, ...$excursionAssigned],
    [],
    [$supplierId => 'Operadora Saona'],
    new DateTimeImmutable('2030-01-15T06:30:00-04:00'),
    AttentionEvaluator::derive($excursionAssigned, new DateTimeImmutable('2030-01-15T07:15:00-04:00'), new DateTimeImmutable('2030-01-15T06:30:00-04:00')),
);
$excJson = json_encode($projectedExcursion, JSON_THROW_ON_ERROR);
check(! str_contains($excJson, '150.00') && ! str_contains($excJson, 'forbidden-email@example.invalid'),
    'Excursion projection excludes pricing and email');
check($projectedExcursion['type'] === 'excursion' && $projectedExcursion['attention'] === ['next_60']
    && $projectedExcursion['pickup'] === [
        'lodging_id'   => $supplierId,
        'lodging_name' => 'Hotel Sol',
        'time'         => '07:15',
        'location'     => 'Lobby',
        'instructions' => 'Estar 10 min antes',
        'pending'      => false,
    ]
    && array_keys($projectedExcursion) === [
        'id', 'origin', 'mission_id', 'revision', 'reservation_id', 'branch_id', 'code', 'holder_name',
        'adults', 'children', 'infants', 'language', 'phone', 'scheduled_at', 'business_date',
        'public_notes', 'internal_notes', 'planning_status', 'execution_status', 'route_changed',
        'closed', 'closed_cause', 'assignment', 'no_show', 'attention', 'as_of', 'type', 'excursion_id',
        'excursion_name', 'shift_id', 'shift_name', 'shift_time', 'pickup', 'details',
    ], 'Excursion projection key set and pickup are exact');

$excursionNoShow = MissionState::applyNoShow($excursionAssigned, $noShowEvidenceSample);
$projectedExcursionNoShow = OperationServiceProjection::project(
    [
        'reservation_id'      => $id,
        'branch_id'           => 'branch-a',
        'code'                => 'R-000010',
        'holder_name'         => 'Carlos Mora',
        'adults'              => 2,
        'children'            => 0,
        'infants'             => 1,
        'language'            => 'es',
        'phone'               => '809-555-0199',
        'excursion_id'        => $id,
        'excursion_name'      => 'Isla Saona',
        'shift_id'            => $missionId,
        'shift_name'          => 'Mañana',
        'shift_time'          => '08:00',
        'lodging_id'          => $supplierId,
        'lodging_name'        => 'Hotel Sol',
        'pickup_time'         => '07:15',
        'pickup_location'     => 'Lobby',
        'pickup_instructions' => 'Estar 10 min antes',
        'pickup_pending'      => false,
        'details'             => null,
        'scheduled_at'        => '2030-01-15T07:15:00-04:00',
        'sort_instant'        => '2030-01-15T11:15:00.000000Z',
        'business_date'       => '2030-01-15',
        'public_notes'        => null,
        'internal_notes'      => null,
    ],
    ['id' => $id, 'service_type' => 'excursion', 'route_id' => null, 'reservation_id' => $id, 'branch_id' => 'branch-a'],
    ['id' => $missionId, ...$excursionNoShow],
    [],
    [$supplierId => 'Operadora Saona'],
    new DateTimeImmutable('2030-01-15T08:00:00-04:00'),
    AttentionEvaluator::derive($excursionNoShow, new DateTimeImmutable('2030-01-15T07:15:00-04:00'), new DateTimeImmutable('2030-01-15T08:00:00-04:00')),
);
check($projectedExcursionNoShow['execution_status'] === 'no_show'
    && $projectedExcursionNoShow['no_show'] === $noShowEvidenceSample
    && $projectedExcursionNoShow['attention'] === [],
    'Excursion no-show projection exposes structured evidence and clears attention');

// RouteSyncRequest::forExcursion invariants (including details field).
$excSync = RouteSyncRequest::forExcursion(
    'operator-a', $id, 1, $missionId, null, $id, false, ['excursion', 'service_date', 'shift', 'lodging', 'pickup', 'passengers', 'supplier', 'details'], '2030-01-15T00:00:00Z', $supplierId,
);
check($excSync->serviceType === 'excursion' && $excSync->routeId === null && $excSync->kind === null && $excSync->supplierId === $supplierId
    && in_array('details', $excSync->changedFields, true),
    'Excursion sync request preserves type, supplier and all 8 changeable fields including details');
fails(fn () => RouteSyncRequest::forExcursion('operator-a', $id, 1, $missionId, null, $id, false, ['flight'], '2030-01-15T00:00:00Z'), InvalidArgumentException::class);
fails(fn () => RouteSyncRequest::forExcursion('operator-a', $id, 1, $missionId, null, $id, false, [], '2030-01-15T00:00:00Z', null, RouteWithdrawalCause::RouteRemoved, false, '2030-01-15T08:00:00-04:00'), InvalidArgumentException::class);
fails(fn () => new RouteSyncRequest('operator-a', $id, 1, $missionId, null, $id, $id, true, [], '2030-01-15T00:00:00Z', TransferRouteKind::Arrival, supplierId: $supplierId), InvalidArgumentException::class);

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

// Own fleet eligibility: exact limits of every rule.
$serviceAt = new DateTimeImmutable('2030-01-15T10:00:00-04:00');
$driverRow = static fn (array $overrides = []): array => (new DriverInput(...[
    'name' => 'Ana Chofer', 'phone' => null, 'languages' => ['es'], 'licenseExpiresOn' => '2030-12-31', 'active' => true, 'unavailability' => [], ...$overrides,
]))->toArray();
$vehicleRow = static fn (array $overrides = []): array => (new VehicleInput(...[
    'name' => 'Ficha 1', 'plate' => null, 'vehicleType' => 'Van', 'passengerCapacity' => 6, 'luggageCapacity' => null, 'active' => true, 'unavailability' => [], ...$overrides,
]))->toArray();
$eligible = ['eligibility' => 'eligible', 'reasons' => [], 'warnings' => []];
$blockedBy = static fn (string ...$reasons): array => ['eligibility' => 'blocked', 'reasons' => $reasons, 'warnings' => []];
$needsReason = ['eligibility' => 'reason_required', 'reasons' => ['resource_overlap'], 'warnings' => []];
$period = static fn (string $starts, string $ends): array => ['starts_at' => $starts, 'ends_at' => $ends, 'reason' => 'Descanso'];

check(ResourceEligibility::OVERLAP_MINUTES === 60, 'Provisional overlap window is 60 minutes');
foreach (['-61 minutes' => $eligible, '-60 minutes' => $eligible, '-3599 seconds' => $needsReason, '-59 minutes' => $needsReason, '+0 minutes' => $needsReason,
    '+59 minutes'       => $needsReason, '+3599 seconds' => $needsReason, '+60 minutes' => $eligible, '+61 minutes' => $eligible] as $distance => $expected) {
    check(ResourceEligibility::driver($driverRow(), $serviceAt, [$serviceAt->modify($distance)]) === $expected, 'Driver overlap at '.$distance);
    check(ResourceEligibility::vehicle($vehicleRow(), 6, $serviceAt, [$serviceAt->modify($distance)]) === $expected, 'Vehicle overlap at '.$distance);
}
check(ResourceEligibility::vehicle($vehicleRow(), 6, $serviceAt, []) === $eligible, 'Exact capacity is eligible');
check(ResourceEligibility::vehicle($vehicleRow(), 7, $serviceAt, []) === $blockedBy('capacity_exceeded'), 'One passenger above capacity blocks');

// The license is valid during its whole expiry date in Santo Domingo, whatever the UTC date is.
$expiring = $driverRow(['licenseExpiresOn' => '2030-01-15']);
check(ResourceEligibility::driver($expiring, new DateTimeImmutable('2030-01-16T03:59:59Z'), []) === $eligible, 'License still valid at 23:59:59 of its expiry date');
check(ResourceEligibility::driver($expiring, new DateTimeImmutable('2030-01-16T04:00:00Z'), []) === $blockedBy('license_expired'), 'License expired at Santo Domingo midnight');
check(ResourceEligibility::driver($driverRow(['licenseExpiresOn' => null]), $serviceAt, []) === ['eligibility' => 'eligible', 'reasons' => [], 'warnings' => ['license_missing']],
    'Missing license date only warns');

// Contiguous half-open periods: the end belongs to the next period or is available.
$resting = $driverRow(['unavailability' => [$period('2030-01-15T10:00:00-04:00', '2030-01-15T12:00:00-04:00'), $period('2030-01-15T12:00:00Z', '2030-01-15T14:00:00Z')]]);
check(array_column($resting['unavailability'], 'starts_at') === ['2030-01-15T08:00:00-04:00', '2030-01-15T10:00:00-04:00'], 'Periods are normalized to Santo Domingo and ordered');
foreach (['07:59:59' => $eligible, '08:00:00' => $blockedBy('resource_unavailable'), '09:59:59' => $blockedBy('resource_unavailable'), '10:00:00' => $blockedBy('resource_unavailable'),
    '11:59:59'       => $blockedBy('resource_unavailable'), '12:00:00' => $eligible] as $time => $expected) {
    check(ResourceEligibility::driver($resting, new DateTimeImmutable('2030-01-15T'.$time.'-04:00'), []) === $expected, 'Unavailability at '.$time);
}
check(ResourceEligibility::vehicle($vehicleRow(['active' => false, 'unavailability' => [$period('2030-01-15T00:00:00-04:00', '2030-01-16T00:00:00-04:00')]]), 7, $serviceAt, [$serviceAt])
    === $blockedBy('resource_inactive', 'resource_unavailable', 'capacity_exceeded', 'resource_overlap'), 'Every reason is reported in a stable order');

fails(fn () => $driverRow(['unavailability' => [$period('2030-01-15T10:00:00-04:00', '2030-01-15T10:00:00-04:00')]]), InvalidArgumentException::class);
fails(fn () => $driverRow(['unavailability' => [$period('2030-01-15T10:00:00', '2030-01-15T11:00:00')]]), InvalidArgumentException::class);
fails(fn () => $driverRow(['languages' => ['es', 'es']]), InvalidArgumentException::class);
fails(fn () => $driverRow(['languages' => ['Spanish']]), InvalidArgumentException::class);
fails(fn () => $driverRow(['licenseExpiresOn' => '2030-02-30']), InvalidArgumentException::class);
fails(fn () => $driverRow(['phone' => 'sin numero']), InvalidArgumentException::class);
fails(fn () => $driverRow(['name' => '   ']), InvalidArgumentException::class);
fails(fn () => $vehicleRow(['passengerCapacity' => 0]), InvalidArgumentException::class);
fails(fn () => $vehicleRow(['luggageCapacity' => -1]), InvalidArgumentException::class);

// Assignment by id keeps its own fingerprint and only adds ids when they exist.
$byId = AssignmentInput::ownFleet($id, $missionId);
check($byId->driverId === $id && $byId->vehicleId === $missionId, 'Own fleet assignment keeps both ids');
fails(fn () => AssignmentInput::ownFleet($id, 'not-a-uuid'), InvalidArgumentException::class);
check(! array_key_exists('driver_id', OperationServiceProjection::eventState($assigned)['assignment']), 'Free-text assignment keeps its previous shape');
$assignedById = MissionState::applyAssignment(['id' => $missionId, 'planning_status' => 'unassigned', 'execution_status' => 'pending', 'route_changed' => false,
    'closed'                                        => false, 'closed_cause' => null, 'assignment_kind' => null, 'supplier_id' => null, 'driver_name' => null, 'vehicle_label' => null,
    'driver_id'                                     => null, 'vehicle_id' => null, 'revision' => 1], $byId->withNames('Ana Chofer', 'Ficha 1'), null);
check(OperationServiceProjection::eventState($assignedById)['assignment'] === ['kind' => 'own', 'driver_id' => $id, 'vehicle_id' => $missionId,
    'driver_name'                                                                     => 'Ana Chofer', 'vehicle_label' => 'Ficha 1'], 'Assignment by id freezes names and ids');

check(AttentionEvaluator::derive([...$baseMission, 'route_changed' => true], $scheduled, $scheduled->modify('-1 day'), resourceConflict: true) === ['route_changed', 'resource_conflict'],
    'Resource conflict follows route_changed');

check(AttentionEvaluator::derive(['planning_status' => 'assigned', 'execution_status' => 'completed', 'route_changed' => false], $scheduled, $scheduled, unregularized: true) === ['unregularized'],
    'A completed service still asks for its regularization');

// Priority: the eight tiers from the flags themselves, with the exact limits of each window.
$tierAt = static fn (int $secondsAhead, array $mission = [], bool $conflict = false, bool $unregularized = false): int => ServicePriority::tier(
    [...$baseMission, ...$mission]['execution_status'],
    AttentionEvaluator::derive([...$baseMission, ...$mission], $scheduled, $scheduled->modify((-$secondsAhead).' seconds'), $conflict, $unregularized),
);
$problems = [[['planning_status' => 'unassigned'], false], [['route_changed' => true], false], [[], true]];
foreach ([[-86400, 1, 1], [-1, 1, 1], [0, 4, 2], [3600, 4, 2], [3601, 5, 3], [7200, 5, 3], [7201, 7, 6], [86400, 7, 6]] as [$ahead, $calm, $troubled]) {
    check($tierAt($ahead) === $calm && $tierAt($ahead, unregularized: true) === $calm, 'Priority without problems at '.$ahead.' seconds');
    foreach ($problems as [$mission, $conflict]) {
        check($tierAt($ahead, $mission, $conflict) === $troubled, 'Priority with a problem at '.$ahead.' seconds');
    }
}
check($tierAt(-60, ['execution_status' => 'in_progress']) === 7 && $tierAt(-60, ['execution_status' => 'in_progress', 'route_changed' => true]) === 6, 'In progress follows the upcoming ones');
foreach (['completed', 'no_show'] as $finished) {
    check($tierAt(-60, ['execution_status' => $finished, 'route_changed' => true], true, true) === 8, 'Finished services go last: '.$finished);
}

// Indicators: the flags of the row plus no-show and unplanned; zero is counted too.
check(ServiceIndicators::of('reservation', 'pending', ['unassigned', 'next_60']) === ['unassigned', 'next_60']
    && ServiceIndicators::of('go_show', 'no_show', ['unregularized']) === ['unregularized', 'no_show', 'unplanned']
    && ServiceIndicators::of('agency_urgent', 'completed', []) === ['unplanned'], 'Indicators extend the attention flags');
check(ServiceIndicators::count([['unassigned', 'overdue'], [], ['overdue']]) === ['unassigned' => 1, 'route_changed' => 0, 'resource_conflict' => 0, 'unregularized' => 0,
    'next_60'                                                                                  => 0, 'next_120' => 0, 'overdue' => 2, 'no_show' => 0, 'unplanned' => 0]
    && array_sum(ServiceIndicators::count([])) === 0, 'A service counts in each of its indicators');

// Regularization states: every allowed and every refused step.
$allowedSteps = ['pending' => ['investigating', 'regularized', 'rejected'], 'investigating' => ['regularized', 'rejected'], 'regularized' => ['investigating'], 'rejected' => ['investigating']];
foreach (RegularizationState::STATUSES as $from) {
    foreach (RegularizationState::STATUSES as $to) {
        if (in_array($to, $allowedSteps[$from], true)) {
            RegularizationState::ensureTransition($from, $to);
        } else {
            fails(fn () => RegularizationState::ensureTransition($from, $to), OperationStateConflict::class);
        }
    }
}
RegularizationState::ensureCommand('investigating', null, null);
RegularizationState::ensureCommand('rejected', 'Sin respaldo', null);
RegularizationState::ensureCommand('regularized', null, $id);
foreach ([['pending', null, null], ['rejected', null, null], ['regularized', null, null], ['investigating', 'Texto', null], ['investigating', null, $id], ['rejected', 'Texto', $id]] as $command) {
    fails(fn () => RegularizationState::ensureCommand(...$command), InvalidArgumentException::class);
}

// Provisional policy: exact window limits, evidence and business date.
$policyNow = new DateTimeImmutable('2030-01-15T12:00:00-04:00');
foreach ([[UnplannedOrigin::GoShow, '+24 hours', '+86401 seconds'], [UnplannedOrigin::AgencyUrgent, '+168 hours', '+604801 seconds']] as [$origin, $lastAdmitted, $firstRefused]) {
    foreach (['-168 hours', '+0 hours', $lastAdmitted] as $distance) {
        UnplannedServicePolicy::ensureWindow($origin, $policyNow->modify($distance), $policyNow);
    }
    foreach (['-604801 seconds', $firstRefused] as $distance) {
        fails(fn () => UnplannedServicePolicy::ensureWindow($origin, $policyNow->modify($distance), $policyNow), InvalidArgumentException::class);
    }
}
UnplannedServicePolicy::ensureLinkableDate('2030-01-15', '2030-01-15');
fails(fn () => UnplannedServicePolicy::ensureLinkableDate('2030-01-15', '2030-01-16'), OperationStateConflict::class);

$declared = static fn (array $overrides = []): UnplannedServiceInput => new UnplannedServiceInput(...[
    'origin'              => UnplannedOrigin::GoShow, 'leadName' => '  Ana   Pérez ', 'adults' => 2, 'children' => 0, 'infants' => 0, 'originId' => $id, 'destinationId' => $missionId,
    'scheduledAt'         => '2030-01-15T03:59:59Z', 'mode' => 'private', 'flight' => null, 'phone' => null, 'language' => null, 'claimedAgencyName' => null, 'internalNote' => null,
    'authorizedBy'        => 'Despacho', 'authorizationReason' => 'En sitio', 'evidenceKinds' => ['voucher', 'email'], 'evidenceNote' => null, ...$overrides,
]);
check($declared()->leadName === 'Ana Pérez' && $declared()->businessDate === '2030-01-14' && $declared()->evidenceKinds === ['email', 'voucher'], 'Declared data is normalized to the Santo Domingo date');
foreach ([['adults' => 0], ['infants'                    => -1], ['adults' => 1000], ['destinationId' => $id], ['mode' => 'bus'], ['phone' => 'llamar'], ['language' => 'ES'], ['leadName' => ' '],
    ['authorizedBy'       => ''], ['authorizationReason' => ' '], ['evidenceKinds' => ['rumor']], ['evidenceKinds' => ['email', 'email']], ['scheduledAt' => '2030-01-15T10:00:00']] as $invalid) {
    fails(fn () => $declared($invalid), InvalidArgumentException::class);
}

// Declared against reserved: what differs, and which instant is the operational one.
$declaredRow = [...$declared()->toArray(), 'kind' => 'arrival'];
$reservedDetail = [...UnplannedServiceProjection::detail($declaredRow), 'adults' => 3, 'mode' => 'shared', 'sort_instant' => '2030-01-15T05:00:00.000000Z'];
check(UnplannedServiceProjection::changedFields(UnplannedServiceProjection::detail($declaredRow), UnplannedServiceProjection::detail($declaredRow)) === []
    && UnplannedServiceProjection::changedFields(UnplannedServiceProjection::detail($declaredRow), $reservedDetail) === ['scheduled_at', 'mode', 'passengers'],
    'A reservation that says what was dispatched has nothing to review');
$unplannedService = ['unplanned' => $declaredRow, 'regularization' => ['status' => 'regularized', 'resolution' => null, 'revision' => 2]];
$pendingView = UnplannedServiceProjection::project($unplannedService, 'pending', $reservedDetail, [$id => 'Aeropuerto']);
check($pendingView['differences'] === ['scheduled_at', 'passengers'] && $pendingView['declared_applies'] === false && $pendingView['claimed_agency'] === null
    && $pendingView['declared']['origin_name'] === 'Aeropuerto' && $pendingView['declared']['destination_name'] === null, 'Only time, passengers and places are marked as differences');
check(UnplannedServiceProjection::project($unplannedService, 'completed', $reservedDetail, [])['declared_applies'] === true
    && UnplannedServiceProjection::operationalInstant($unplannedService, 'pending', $reservedDetail) == new DateTimeImmutable('2030-01-15T05:00:00Z')
    && UnplannedServiceProjection::operationalInstant($unplannedService, 'in_progress', $reservedDetail) == new DateTimeImmutable('2030-01-15T03:59:59Z'),
    'Once started, what was declared is what was performed');

// Driver privacy projection: omit phone & unavailability reason unless caller has operations.dispatch.
$rawDriverV1 = [
    'id'                 => $id,
    'name'               => 'Luis Chofer',
    'phone'              => '809-555-0199',
    'languages'          => ['es'],
    'license_expires_on' => '2033-05-01',
    'active'             => true,
    'unavailability'     => [
        ['starts_at' => '2030-01-15T08:00:00-04:00', 'ends_at' => '2030-01-15T12:00:00-04:00', 'reason' => 'Cita personal'],
    ],
    'revision' => 1,
];
$rawDriverV2Phone = [...$rawDriverV1, 'phone' => null, 'revision' => 2];
$rawDriverV3Reason = [
    ...$rawDriverV2Phone,
    'unavailability' => [
        ['starts_at' => '2030-01-15T08:00:00-04:00', 'ends_at' => '2030-01-15T12:00:00-04:00', 'reason' => 'Descanso medico'],
    ],
    'revision' => 3,
];
check(DriverProjection::forReader($rawDriverV1, true) === $rawDriverV1, 'Dispatch keeps full driver record');
check(DriverProjection::forReader($rawDriverV2Phone, true)['phone'] === null, 'Dispatch distinguishes null phone');
$redactedV1 = DriverProjection::forReader($rawDriverV1, false);
check(! array_key_exists('phone', $redactedV1)
    && $redactedV1['license_expires_on'] === '2033-05-01'
    && $redactedV1['unavailability'] === [['starts_at' => '2030-01-15T08:00:00-04:00', 'ends_at' => '2030-01-15T12:00:00-04:00']]
    && ! str_contains(json_encode($redactedV1, JSON_THROW_ON_ERROR), '809-555-0199')
    && ! str_contains(json_encode($redactedV1, JSON_THROW_ON_ERROR), 'Cita personal'),
    'Read-only projection omits phone and unavailability reason while preserving dates and license');
$histPhoneOnly = DriverProjection::historyForReader([
    'operation_id' => $id, 'entity_id' => $id, 'actor_user_id' => 1, 'before' => $rawDriverV1, 'after' => $rawDriverV2Phone, 'occurred_at' => '2030-01-15T12:00:00+00:00',
], false);
$histReasonOnly = DriverProjection::historyForReader([
    'operation_id' => $missionId, 'entity_id' => $id, 'actor_user_id' => 1, 'before' => $rawDriverV2Phone, 'after' => $rawDriverV3Reason, 'occurred_at' => '2030-01-15T12:05:00+00:00',
], false);
$histInitial = DriverProjection::historyForReader([
    'operation_id' => $supplierId, 'entity_id' => $id, 'actor_user_id' => 1, 'before' => null, 'after' => $rawDriverV1, 'occurred_at' => '2030-01-15T11:55:00+00:00',
], false);
check(($histPhoneOnly['restricted_changes'] ?? []) === ['phone']
    && ($histReasonOnly['restricted_changes'] ?? []) === ['unavailability_reason']
    && ! array_key_exists('restricted_changes', $histInitial)
    && ! array_key_exists('phone', $histPhoneOnly['before']) && ! array_key_exists('phone', $histPhoneOnly['after'])
    && ! array_key_exists('reason', $histReasonOnly['after']['unavailability'][0])
    && ! str_contains(json_encode([$histInitial, $histPhoneOnly, $histReasonOnly], JSON_THROW_ON_ERROR), 'Cita personal')
    && ! str_contains(json_encode([$histInitial, $histPhoneOnly, $histReasonOnly], JSON_THROW_ON_ERROR), 'Descanso medico')
    && ! str_contains(json_encode([$histInitial, $histPhoneOnly, $histReasonOnly], JSON_THROW_ON_ERROR), '809-555-0199'),
    'History flags hidden phone or reason changes without exposing values');

// Committed cost: what it depends on, when it stands and what each answer of the agreed rates leaves recorded.
$transferBasis = ServiceCost::basis('transfer', ['business_date' => '2030-01-15', 'kind' => 'arrival', 'origin_id' => $id, 'destination_id' => $missionId, 'mode' => 'private',
    'adults'                                                     => 2, 'children' => 1, 'infants' => 0, 'phone' => '809-555-0100', 'scheduled_at' => '2030-01-15T10:00:00-04:00', 'flight' => 'AA1']);
check(array_keys($transferBasis) === ['date', 'kind', 'origin_id', 'destination_id', 'mode', 'adults', 'children', 'infants'], 'A cost depends on neither the hour, the flight nor the customer');
$agreedRate = ['id' => $id, 'revision' => 3, 'charge_unit' => 'service', 'vehicle' => 'Van', 'currency' => 'DOP', 'quote' => ['total' => '90.00', 'lines' => [['concept' => 'service']]]];
$agreedCost = ServiceCost::entry($supplierId, $transferBasis, ['status' => 'agreed', 'rates' => [$agreedRate]]);
check([$agreedCost['status'], $agreedCost['amount'], $agreedCost['rate_revision'], $agreedCost['candidates']] === ['agreed', '90.00', 3, []], 'An agreed rate commits its total and revision');
$unpricedCost = ServiceCost::entry($supplierId, $transferBasis, ['status' => 'agreed', 'rates' => [[...$agreedRate, 'quote' => ['total' => null, 'lines' => []]]]]);
check([$unpricedCost['status'], $unpricedCost['amount'], $unpricedCost['rate_id']] === ['rule_pending', null, $id], 'A rate without an age amount commits no total');
$excursionDetail = ['business_date' => '2030-01-15', 'excursion_id' => $id, 'shift_id' => $id, 'adults' => 2, 'children' => 0, 'infants' => 0];
check(! array_key_exists('units', ServiceCost::basis('excursion', [...$excursionDetail, 'units' => null]))
    && ServiceCost::basis('excursion', [...$excursionDetail, 'units' => ['name' => 'Buggy', 'count' => 2]])['units']['count'] === 2, 'The units sold are part of what an excursion costs');
$noCost = ServiceCost::entry($supplierId, $transferBasis, ['status' => 'none', 'rates' => []]);
$severalCosts = ServiceCost::entry($supplierId, $transferBasis, ['status' => 'ambiguous', 'rates' => [$agreedRate, [...$agreedRate, 'revision' => 4]]]);
check([$severalCosts['status'], $severalCosts['amount'], $severalCosts['rate_id'], count($severalCosts['candidates'])] === ['ambiguous', null, null, 2], 'Several rates are listed and none chosen');
$changedBasis = [...$transferBasis, 'adults' => 3];
$alternative = [...$agreedRate, 'id' => $missionId];
$revised = [...$agreedRate, 'revision' => 4, 'quote' => ['total' => '95.00', 'lines' => [['concept' => 'service', 'subtotal' => '95.00']]]];
$options = ['status' => 'ambiguous', 'rates' => [$alternative, $revised]];
$manual = [...$agreedCost, 'choice_revision' => 2];
$recalculated = ServiceCost::entry($supplierId, $changedBasis, $options, $manual);
check([$recalculated['rate_id'], $recalculated['rate_revision'], $recalculated['amount'], $recalculated['lines'], $recalculated['candidates']]
    === [$id, 4, '95.00', $revised['quote']['lines'], []], 'Changed basis uses the fresh quote of the manually chosen rate among all options');
check(ServiceCost::entry($supplierId, $changedBasis, $options, $agreedCost)['status'] === 'ambiguous'
    && ServiceCost::entry($id, $changedBasis, $options, $manual)['status'] === 'ambiguous', 'Neither an automatic rate nor a different supplier carries a choice forward');
check(ServiceCost::entry($supplierId, $changedBasis, ['status' => 'agreed', 'rates' => [$alternative]], $manual)['status'] === 'none',
    'A different rate cannot silently replace a choice');
$storedBasis = array_reverse($transferBasis, true);
check(ServiceCost::stands([...$agreedCost, 'basis' => $storedBasis], $supplierId, $transferBasis, true) && ! ServiceCost::stands($agreedCost, $id, $transferBasis, false)
    && ! ServiceCost::stands($agreedCost, $supplierId, [...$transferBasis, 'adults' => 3], false), 'An agreed cost stands until the supplier or the service change');
check(ServiceCost::stands($noCost, $supplierId, $transferBasis, false) && ! ServiceCost::stands($noCost, $supplierId, $transferBasis, true), 'Only assigning again looks for a missing rate');
check(ServiceCost::stands(null, null, null, true) && ServiceCost::stands(ServiceCost::released(), null, null, false) && ! ServiceCost::stands($agreedCost, null, null, false), 'Only a committed cost is released');
check(ServiceCost::repeats([...$noCost, 'revision' => 4], $noCost) && ! ServiceCost::repeats($noCost, $agreedCost) && ! ServiceCost::repeats(null, $noCost), 'The same answer is not recorded twice');

echo "Apollo operations domain verified\n";
