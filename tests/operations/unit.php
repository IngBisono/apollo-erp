<?php

declare(strict_types=1);

use Apollo\Operations\Domain\AssignmentInput;
use Apollo\Operations\Domain\AttentionEvaluator;
use Apollo\Operations\Domain\MissionState;
use Apollo\Operations\Domain\NoShowInput;
use Apollo\Operations\Domain\OperationServiceProjection;
use Apollo\Operations\Domain\OperationStateConflict;
use Apollo\Operations\Domain\OperationText;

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
);
$json = json_encode($projected, JSON_THROW_ON_ERROR);
check(! str_contains($json, '99.99') && ! str_contains($json, 'forbidden-email@example.invalid'), 'Projection excludes pricing and email even if present in source map');
check($projected['type'] === 'transfer' && array_keys($projected) === [
    'id', 'mission_id', 'revision', 'reservation_id', 'branch_id', 'code', 'holder_name',
    'adults', 'children', 'infants', 'language', 'phone', 'scheduled_at', 'business_date',
    'public_notes', 'internal_notes', 'planning_status', 'execution_status', 'route_changed',
    'closed', 'closed_cause', 'assignment', 'no_show', 'attention', 'as_of', 'type', 'route_id', 'lead_name',
    'kind', 'flight', 'mode', 'origin_name', 'destination_name', 'stops',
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
        'id', 'mission_id', 'revision', 'reservation_id', 'branch_id', 'code', 'holder_name',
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

echo "Apollo operations domain verified\n";
