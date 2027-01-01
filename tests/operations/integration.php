<?php

declare(strict_types=1);

use Apollo\Catalog\CatalogServiceProvider;
use Apollo\Excursions\Application\ExcursionCommand;
use Apollo\Excursions\Application\Excursions;
use Apollo\Excursions\Domain\ExcursionInput;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Identity\IdentityServiceProvider;
use Apollo\Operations\Application\Fleet;
use Apollo\Operations\Application\FleetCommand;
use Apollo\Operations\Application\OperationConflict;
use Apollo\Operations\Application\OperationNotFound;
use Apollo\Operations\Application\Operations;
use Apollo\Operations\Application\ServiceCosts;
use Apollo\Operations\Application\UnplannedServices;
use Apollo\Operations\Domain\AssignmentInput;
use Apollo\Operations\Domain\DriverInput;
use Apollo\Operations\Domain\FleetKind;
use Apollo\Operations\Domain\NoShowInput;
use Apollo\Operations\Domain\OperationClock;
use Apollo\Operations\Domain\ServiceIndicators;
use Apollo\Operations\Domain\ServicePriority;
use Apollo\Operations\Domain\UnplannedOrigin;
use Apollo\Operations\Domain\UnplannedServiceInput;
use Apollo\Operations\Domain\VehicleInput;
use Apollo\Parties\Application\Parties;
use Apollo\Parties\Application\PartyCommand;
use Apollo\Parties\Contracts\SupplierDirectory;
use Apollo\Parties\Domain\PartnerDetails;
use Apollo\Parties\Domain\PartyKind;
use Apollo\Parties\PartiesServiceProvider;
use Apollo\Platform\PlatformServiceProvider;
use Apollo\Rates\Application\TransferRateCommand;
use Apollo\Rates\Application\TransferRates;
use Apollo\Rates\Domain\TransferTerms;
use Apollo\Rates\RatesServiceProvider;
use Apollo\Reservations\Application\ReservationCommand;
use Apollo\Reservations\Application\ReservationConflict;
use Apollo\Reservations\Application\ReservationRestoreCommand;
use Apollo\Reservations\Application\Reservations;
use Apollo\Reservations\Application\ReservationStatusCommand;
use Apollo\Reservations\Application\Vouchers;
use Apollo\Reservations\Contracts\OperationalStatusDirectory;
use Apollo\Reservations\Contracts\RouteSync;
use Apollo\Reservations\Contracts\RouteSyncConflict;
use Apollo\Reservations\Contracts\RouteSyncRequest;
use Apollo\Reservations\Contracts\RouteWithdrawalCause;
use Apollo\Reservations\Contracts\TransferRouteKind;
use Apollo\Reservations\Domain\ExcursionReservationInput;
use Apollo\Reservations\Domain\RateChoice;
use Apollo\Reservations\Domain\ReservationHeaderInput;
use Apollo\Reservations\Domain\ReservationRouteInput;
use Apollo\Reservations\Domain\ReservationStatus;
use Apollo\Reservations\Domain\ReservationText;
use Apollo\Reservations\ReservationsServiceProvider;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Contracts\Container\BindingResolutionException;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Symfony\Component\Process\Process;
use Webkul\Security\Models\User;

require dirname(__DIR__).'/identity/support.php';
require dirname(__DIR__).'/core/postgres-contention.php';
$app = require $root.'/apps/apollo/bootstrap.php';
$app->make(Kernel::class)->bootstrap();
set_exception_handler(function (Throwable $error): void {
    $site = basename($error->getFile()) === 'support.php' ? $error->getTrace()[0] : [];
    fwrite(STDERR, 'Operations fixture: '.$error::class.' at '.basename($site['file'] ?? $error->getFile()).':'.($site['line'] ?? $error->getLine()).PHP_EOL);
    exit(1);
});
check(str_starts_with((string) getenv('APOLLO_TEST_CONTAINER'), 'apollo-session-')
    && DB::getDriverName() === 'pgsql' && DB::getDatabaseName() === 'apollo_session_test', 'Disposable PostgreSQL required');

const OPS_OPERATOR = 'operator-ops-fixture';
const OPS_AIRPORT = '11c2c1c8-f340-401d-811b-9173a47c5e33';
const OPS_AIRPORT_B = '12c2c1c8-f340-401d-811b-9173a47c5e33';
const OPS_LODGING = '2211b15b-2200-4a85-99e4-48df3c964f51';
const OPS_ZONE = '33b34034-f6ed-43c3-b4be-c919558a9bf7';
const OPS_RATE = '44b34034-f6ed-43c3-b4be-c919558a9bf7';

// Queries of the daily list (a page without suppliers or lodgings to name needs fewer) and of the unplanned tray. They may only change on purpose, never with the services.
const TOWER_LIST = 23;
const TOWER_TRAY = 12;

$actorUserId = (int) User::withoutEvents(fn () => User::query()->forceCreate([
    'name'     => 'Ops Integration Actor', 'email' => Str::uuid().'@example.invalid',
    'password' => Hash::make(Str::random(32)), 'is_active' => true,
])->getKey());
$capabilitiesRef = (object) ['capabilities' => null, 'branch' => null, 'userId' => $actorUserId];
$app->instance(OperatorAccess::class, new class($capabilitiesRef) implements OperatorAccess
{
    public function __construct(private object $state) {}

    public function authorizeAny(array $capabilities): AuthorizedActor
    {
        if ($this->state->capabilities !== null && array_intersect($capabilities, $this->state->capabilities) === []) {
            throw new AccessDenied;
        }

        $capabilities = $this->state->capabilities ?? ['operations.view', 'operations.dispatch', 'operations.transition', 'operations.costs'];

        return new AuthorizedActor((int) $this->state->userId, 'c518f09e-fe26-4bd0-90a9-be1262486314', OPS_OPERATOR, $this->state->branch, $capabilities);
    }
});

$clockRef = (object) ['now' => new DateTimeImmutable('2032-01-15T12:00:00-04:00')];
$app->instance(OperationClock::class, new class($clockRef) implements OperationClock
{
    public function __construct(private object $state) {}

    public function now(): DateTimeImmutable
    {
        return $this->state->now;
    }
});

$reservations = $app->make(Reservations::class);
$operations = $app->make(Operations::class);
$fleet = $app->make(Fleet::class);
$unplanned = $app->make(UnplannedServices::class);

/** A registered driver and vehicle of their own for cases that only need an own-fleet mission. */
function opsSpareFleet(): AssignmentInput
{
    [$driver, $vehicle] = [(string) Str::uuid(), (string) Str::uuid()];
    $common = ['operator_id' => OPS_OPERATOR, 'name' => 'Comodín', 'active' => true, 'unavailability' => '[]', 'revision' => 1];
    DB::table('apollo_operations_drivers')->insert([...$common, 'id' => $driver, 'languages' => '[]']);
    DB::table('apollo_operations_vehicles')->insert([...$common, 'id' => $vehicle, 'vehicle_type' => 'Bus', 'passenger_capacity' => 999]);

    return AssignmentInput::ownFleet($driver, $vehicle);
}

/**
 * Stores a typed own assignment exactly as it was recorded before the server rejected new ones.
 *
 * @return array{operation: string, assignment: AssignmentInput}
 */
function opsSeedFreeText(string $missionId, int $revision, int $actorUserId, string $driver, string $vehicle): array
{
    $operation = (string) Str::uuid();
    $assignment = AssignmentInput::own($driver, $vehicle);
    $before = ['planning_status' => 'unassigned', 'execution_status' => 'pending', 'route_changed' => false, 'assignment' => null, 'revision' => $revision];
    DB::table('apollo_operations_missions')->where('operator_id', OPS_OPERATOR)->where('id', $missionId)->update([
        'planning_status' => 'assigned', 'assignment_kind' => 'own', 'driver_name' => $driver, 'vehicle_label' => $vehicle, 'revision' => $revision + 1,
    ]);
    DB::table('apollo_operations_mission_events')->insert([
        'operator_id'   => OPS_OPERATOR, 'operation_id' => $operation, 'mission_id' => $missionId, 'event_type' => 'assigned',
        'actor_user_id' => $actorUserId, 'actor_membership_id' => 'c518f09e-fe26-4bd0-90a9-be1262486314',
        'fingerprint'   => hash('sha256', json_encode(['action' => 'assign', 'mission_id' => $missionId, 'expected_revision' => $revision,
            'assignment'                                        => $assignment->toArray(), 'reason' => null], JSON_THROW_ON_ERROR)),
        'reason' => null, 'changed_fields' => '[]', 'occurred_at' => gmdate('c'),
        'before' => json_encode($before, JSON_THROW_ON_ERROR),
        'after'  => json_encode([...$before, 'planning_status' => 'assigned', 'assignment' => $assignment->toArray(), 'revision' => $revision + 1], JSON_THROW_ON_ERROR),
    ]);

    return ['operation' => $operation, 'assignment' => $assignment];
}

if (($argv[1] ?? '') === 'assign-contender') {
    $input = json_decode(file_get_contents('php://stdin'), true, flags: JSON_THROW_ON_ERROR);
    DB::select("SELECT set_config('application_name', ?, false)", [$input['connection']]);
    DB::statement("SET lock_timeout = '35s'");
    try {
        $operations->assign(
            $input['mission_id'],
            $input['operation_id'],
            (int) $input['expected_revision'],
            match (true) {
                isset($input['supplier_id']) => AssignmentInput::supplier($input['supplier_id'], null, null),
                isset($input['driver_id'])   => AssignmentInput::ownFleet($input['driver_id'], $input['vehicle_id']),
                default                      => opsSpareFleet(),
            },
            isset($input['supplier_id']) ? 'Servicio urgente' : null,
        );
        check($input['wins'] ?? false, 'Competing assignment must fail');
    } catch (OperationConflict $conflict) {
        echo json_encode(['error' => $conflict->errorCode], JSON_THROW_ON_ERROR);
    }
    exit;
}

if (($argv[1] ?? '') === 'cost-contender') {
    $input = json_decode(file_get_contents('php://stdin'), true, flags: JSON_THROW_ON_ERROR);
    DB::select("SELECT set_config('application_name', ?, false)", [$input['connection']]);
    DB::statement("SET lock_timeout = '35s'");
    try {
        $app->make(ServiceCosts::class)->choose($input['service_id'], $input['operation_id'], (int) $input['expected_revision'], $input['rate_id'], null);
        check(false, 'Competing choice must fail');
    } catch (OperationConflict $conflict) {
        echo json_encode(['error' => $conflict->errorCode], JSON_THROW_ON_ERROR);
    }
    exit;
}

if (($argv[1] ?? '') === 'no-show-contender') {
    $input = json_decode(file_get_contents('php://stdin'), true, flags: JSON_THROW_ON_ERROR);
    DB::select("SELECT set_config('application_name', ?, false)", [$input['connection']]);
    DB::statement("SET lock_timeout = '35s'");
    $clockRef->now = new DateTimeImmutable($input['now']);
    try {
        $operations->recordNoShow(
            $input['mission_id'],
            $input['operation_id'],
            (int) $input['expected_revision'],
            NoShowInput::create(
                $input['arrived_at'],
                $input['wait_ended_at'],
                [['channel' => 'phone', 'attempted_at' => $input['attempted_at'], 'result' => 'no_answer']],
                'No-show concurrente',
            ),
        );
        echo json_encode(['ok' => true], JSON_THROW_ON_ERROR);
    } catch (OperationConflict $conflict) {
        echo json_encode(['error' => $conflict->errorCode], JSON_THROW_ON_ERROR);
    }
    exit;
}

if (($argv[1] ?? '') === 'regularize-contender') {
    $input = json_decode(file_get_contents('php://stdin'), true, flags: JSON_THROW_ON_ERROR);
    DB::select("SELECT set_config('application_name', ?, false)", [$input['connection']]);
    DB::statement("SET lock_timeout = '35s'");
    $clockRef->now = new DateTimeImmutable($input['now']);
    $capabilitiesRef->userId = $input['actor_user_id'];
    try {
        $result = $unplanned->regularize($input['service_id'], $input['operation_id'], (int) $input['expected_revision'],
            $input['target'], 'Regularización concurrente', null, $input['route_id']);
        echo json_encode(['status' => $result['unplanned']['regularization']['status']], JSON_THROW_ON_ERROR);
    } catch (OperationConflict $conflict) {
        echo json_encode(['error' => $conflict->errorCode], JSON_THROW_ON_ERROR);
    }
    exit;
}

if (($argv[1] ?? '') === 'cancel-contender') {
    $input = json_decode(file_get_contents('php://stdin'), true, flags: JSON_THROW_ON_ERROR);
    DB::select("SELECT set_config('application_name', ?, false)", [$input['connection']]);
    DB::statement("SET lock_timeout = '35s'");
    try {
        $reservations->changeStatus(new ReservationStatusCommand(
            $input['reservation_id'],
            $input['operation_id'],
            (int) $input['expected_revision'],
            ReservationStatus::Cancelled,
            'Cancelación concurrente',
        ));
        echo json_encode(['ok' => true], JSON_THROW_ON_ERROR);
    } catch (ReservationConflict $conflict) {
        echo json_encode(['error' => $conflict->errorCode], JSON_THROW_ON_ERROR);
    }
    exit;
}

function opsReservationCommand(string $id, string $operation, int $expectedRevision, string $instant, int $adults = 2, string $originId = OPS_AIRPORT, string $mode = 'private', string $notes = 'Nota inicial', string $rateId = OPS_RATE, ?string $flight = 'AA900'): ReservationCommand
{
    $routeId = $expectedRevision === 0 ? null : DB::table('apollo_reservation_routes')
        ->where('operator_id', OPS_OPERATOR)->where('reservation_id', $id)->where('position', 1)->value('id');

    return new ReservationCommand(
        $id,
        $operation,
        $expectedRevision,
        new ReservationHeaderInput('Titular Ops', 'ops-private@example.invalid', '809-555-0144', $adults, 0, 0, [], 'es', 'Public '.$notes, 'Internal '.$notes, 'office', null, null, null, false, null),
        [new ReservationRouteInput($originId, OPS_LODGING, ReservationText::parseInstant($instant), $mode, $flight, RateChoice::authorized($rateId, 1), $routeId)],
    );
}

// Seed catalog, rates and suppliers (active transport, inactive transport, excursion-only).
DB::table('apollo_catalog_zones')->insert([
    'operator_id' => OPS_OPERATOR, 'id' => OPS_ZONE, 'name' => 'Ops Zone', 'code' => 'OPS-Z', 'active' => true, 'revision' => 1,
]);
DB::table('apollo_catalog_places')->insert([
    ['operator_id' => OPS_OPERATOR, 'id' => OPS_AIRPORT, 'name' => 'Ops Airport One', 'type' => 'airport', 'aliases' => '[]', 'active' => true, 'revision' => 1],
    ['operator_id' => OPS_OPERATOR, 'id' => OPS_AIRPORT_B, 'name' => 'Ops Airport Two', 'type' => 'airport', 'aliases' => '[]', 'active' => true, 'revision' => 1],
    ['operator_id' => OPS_OPERATOR, 'id' => OPS_LODGING, 'name' => 'Ops Hotel', 'type' => 'lodging', 'aliases' => '[]', 'active' => true, 'revision' => 1],
]);
DB::table('apollo_catalog_place_zones')->insert([
    'operator_id' => OPS_OPERATOR, 'place_id' => OPS_LODGING, 'zone_id' => OPS_ZONE, 'starts_on' => '2032-01-01', 'ends_on' => '2032-02-01',
]);
$rates = $app->make(TransferRates::class);
$rates->apply(new TransferRateCommand(OPS_RATE, OPS_RATE, 0, new TransferTerms(
    OPS_AIRPORT, OPS_ZONE, 'private', 'SUV', 6, 'service', 'USD', '99.99', '2032-01-01', '2032-02-01', null, true,
)));
$rateB = (string) Str::uuid();
$rates->apply(new TransferRateCommand($rateB, $rateB, 0, new TransferTerms(
    OPS_AIRPORT_B, OPS_ZONE, 'private', 'SUV', 6, 'service', 'USD', '110.00', '2032-01-01', '2032-02-01', null, true,
)));

$parties = $app->make(Parties::class);
$transportSupplierId = (string) Str::uuid();
$parties->apply(new PartyCommand(PartyKind::Supplier, null, $transportSupplierId, $transportSupplierId, 0, true, null, ['transport'], null,
    new PartnerDetails('Transporte Activo', null, null, null), null));
$excursionSupplierId = (string) Str::uuid();
$parties->apply(new PartyCommand(PartyKind::Supplier, null, $excursionSupplierId, $excursionSupplierId, 0, true, null, ['excursion'], null,
    new PartnerDetails('Excursiones Solo', null, null, null), null));
$inactiveSupplierId = (string) Str::uuid();
$parties->apply(new PartyCommand(PartyKind::Supplier, null, $inactiveSupplierId, $inactiveSupplierId, 0, false, null, ['transport'], null,
    new PartnerDetails('Transporte Inactivo', null, null, null), null));

$supplierDirectory = $app->make(SupplierDirectory::class);
check(array_column($supplierDirectory->transportSuppliers(OPS_OPERATOR), 'id') === [$transportSupplierId], 'Only active transport supplier returned');
check($supplierDirectory->transportSuppliers('operator-other') === [], 'Foreign operator suppliers isolated');
check($supplierDirectory->supplier(OPS_OPERATOR, $excursionSupplierId) === ['name' => 'Excursiones Solo', 'available' => true, 'services' => ['excursion']], 'Excursion-only supplier flagged');
check($supplierDirectory->supplier(OPS_OPERATOR, $inactiveSupplierId)['available'] === false, 'Inactive supplier flagged');

// 0. Without OperationsServiceProvider registered, Reservations fails loudly instead of silently skipping sync.
$appWithoutOps = require $root.'/apps/core/bootstrap/app.php';
$appWithoutOps->register(PlatformServiceProvider::class);
$appWithoutOps->register(IdentityServiceProvider::class);
$appWithoutOps->register(CatalogServiceProvider::class);
$appWithoutOps->register(PartiesServiceProvider::class);
$appWithoutOps->register(RatesServiceProvider::class);
$appWithoutOps->register(ReservationsServiceProvider::class);
fails(fn () => $appWithoutOps->make(Reservations::class), BindingResolutionException::class);

// 1. Atomic rollback test: if Operations sync fails, Reservation is NOT saved either.
$failingSync = new class implements RouteSync
{
    public function syncRoute(RouteSyncRequest $request): bool
    {
        throw new RuntimeException('Simulated operations failure');
    }
};
$originalSync = $app->make(RouteSync::class);
$app->instance(RouteSync::class, $failingSync);
$rollbackResId = (string) Str::uuid();
$rollbackReservations = $app->make(Reservations::class);
try {
    $rollbackReservations->apply(opsReservationCommand($rollbackResId, $rollbackResId, 0, '2032-01-15T10:00:00-04:00'));
    check(false, 'Failure in Operations sync must abort transaction');
} catch (RuntimeException) {
    check(DB::table('apollo_reservations')->where('id', $rollbackResId)->doesntExist()
        && DB::table('apollo_reservation_routes')->where('reservation_id', $rollbackResId)->doesntExist()
        && DB::table('apollo_operations_services')->where('reservation_id', $rollbackResId)->doesntExist(),
        'Operations failure rolls back reservation and route atomically');
}
$app->instance(RouteSync::class, $originalSync);

// 2. Reservation create -> exactly 1 service, 1 mission, 2 stops (pickup, dropoff); replay duplicates nothing.
$resId = (string) Str::uuid();
$createOpId = $resId;
$createdRes = $reservations->apply(opsReservationCommand($resId, $createOpId, 0, '2032-01-15T13:00:00-04:00'));
$reservations->apply(opsReservationCommand($resId, $createOpId, 0, '2032-01-15T13:00:00-04:00'));

$services = DB::table('apollo_operations_services')->where('operator_id', OPS_OPERATOR)->where('reservation_id', $resId)->get();
check($services->count() === 1, 'Create creates 1 operational service even after replay');
$svcId = (string) $services->first()->id;
$view = $operations->findService($svcId);
$missionId = $view['mission_id'];
$legacySyncFingerprint = hash('sha256', json_encode([
    'sync'           => 'create',
    'operation_id'   => $createOpId,
    'reservation_id' => $resId,
    'route_id'       => $createdRes['routes'][0]['id'],
    'mission_id'     => $missionId,
    'changed_fields' => [],
], JSON_THROW_ON_ERROR));
check(DB::table('apollo_operations_mission_events')->where('operator_id', OPS_OPERATOR)
    ->where('operation_id', $createOpId)->value('fingerprint') === $legacySyncFingerprint,
    'Arrival mission sync preserves the original fingerprint format');
check(count($view['stops']) === 2 && $view['stops'][0]['stop_type'] === 'pickup' && $view['stops'][1]['stop_type'] === 'dropoff',
    'Two ordered pickup/dropoff stops created');
check($view['stops'][0]['place_name'] === 'Ops Airport One' && $view['stops'][1]['place_name'] === 'Ops Hotel',
    'Stop place names resolved via Reservations->Catalog contract');
check(! str_contains(json_encode($view, JSON_THROW_ON_ERROR), '99.99') && ! str_contains(json_encode($view, JSON_THROW_ON_ERROR), 'ops-private@example.invalid'),
    'Operations projection never receives rate price or email');

// 3. Supplier validation (excursion-only & inactive rejected).
fails(fn () => $operations->assign($missionId, (string) Str::uuid(), 1, AssignmentInput::supplier($excursionSupplierId, null, null), null), InvalidArgumentException::class);
fails(fn () => $operations->assign($missionId, (string) Str::uuid(), 1, AssignmentInput::supplier($inactiveSupplierId, null, null), null), InvalidArgumentException::class);

// 4. Midnight boundaries in Santo Domingo: 03:59Z (23:59 prev day) vs 04:00Z (00:00 same day).
$lateNightId = (string) Str::uuid();
$midnightId = (string) Str::uuid();
$reservations->apply(opsReservationCommand($lateNightId, $lateNightId, 0, '2032-01-15T03:59:00Z')); // 2032-01-14 23:59-04:00
$reservations->apply(opsReservationCommand($midnightId, $midnightId, 0, '2032-01-15T04:00:00Z')); // 2032-01-15 00:00-04:00
$day14 = $operations->listServices('2032-01-14', [], 1);
$day15 = $operations->listServices('2032-01-15', [], 1);
check(array_column($day14['data'], 'reservation_id') === [$lateNightId], '23:59-04:00 stays on Jan 14');
check(array_column($day15['data'], 'reservation_id') === [$midnightId, $resId], '00:00-04:00 starts on Jan 15 ordered before 13:00');

// 5. Injectable clock boundary checks (60 min, 120 min, overdue).
$clockRef->now = new DateTimeImmutable('2032-01-15T12:00:00-04:00'); // scheduled_at = 13:00-04:00 -> +60m exact
check($operations->findService($svcId)['attention'] === ['unassigned', 'next_60'], 'Exact 60m emits next_60');
$clockRef->now = new DateTimeImmutable('2032-01-15T11:59:59-04:00'); // +60m01s
check($operations->findService($svcId)['attention'] === ['unassigned', 'next_120'], '60m01s emits next_120');
$clockRef->now = new DateTimeImmutable('2032-01-15T11:00:00-04:00'); // +120m exact
check($operations->findService($svcId)['attention'] === ['unassigned', 'next_120'], 'Exact 120m emits next_120');
$clockRef->now = new DateTimeImmutable('2032-01-15T10:59:59-04:00'); // +120m01s
check($operations->findService($svcId)['attention'] === ['unassigned'], '120m01s omits timing flags');
$clockRef->now = new DateTimeImmutable('2032-01-15T13:00:01-04:00'); // -1s overdue
check($operations->findService($svcId)['attention'] === ['unassigned', 'overdue'], '1s past pending service emits overdue');

// 6. Unassigned schedule/route edit advances mission revision, keeps route_changed=false and records changed_fields.
$unassignedEditResId = (string) Str::uuid();
$reservations->apply(opsReservationCommand($unassignedEditResId, $unassignedEditResId, 0, '2032-01-16T14:00:00-04:00'));
$unassignedSvcId = (string) DB::table('apollo_operations_services')->where('operator_id', OPS_OPERATOR)->where('reservation_id', $unassignedEditResId)->value('id');
$unassignedMissionId = $operations->findService($unassignedSvcId)['mission_id'];
$reservations->apply(opsReservationCommand($unassignedEditResId, (string) Str::uuid(), 1, '2032-01-16T16:00:00-04:00', 3, OPS_AIRPORT_B, 'private', 'Nota inicial', $rateB));
$unassignedAfterEdit = $operations->findService($unassignedSvcId);
check($unassignedAfterEdit['revision'] === 2 && $unassignedAfterEdit['route_changed'] === false && $unassignedAfterEdit['planning_status'] === 'unassigned',
    'Unassigned route edit bumps revision keeping route_changed=false');
$unassignedEvents = $operations->events($unassignedSvcId, 1)['data'];
check($unassignedEvents[0]['event_type'] === 'route_changed'
    && $unassignedEvents[0]['changed_fields'] === ['origin', 'scheduled_at', 'passengers']
    && $unassignedEvents[1]['changed_fields'] === [],
    'Unassigned route_changed event records changed_fields only');
try {
    $operations->assign($unassignedMissionId, (string) Str::uuid(), 1, opsSpareFleet(), null);
    check(false, 'Assigning unassigned mission with pre-edit revision must fail');
} catch (OperationConflict $conflict) {
    check($conflict->errorCode === 'conflict', 'Stale revision on unassigned mission returns conflict');
}
$freshAssigned = $operations->assign($unassignedMissionId, (string) Str::uuid(), 2, opsSpareFleet(), null);
check($freshAssigned['revision'] === 3 && $freshAssigned['planning_status'] === 'assigned', 'Assigning with updated revision succeeds');

// 6a. Flight-only reservation edit marks assigned mission route_changed with changed_fields = ['flight'].
$reservations->apply(opsReservationCommand($unassignedEditResId, (string) Str::uuid(), 2, '2032-01-16T16:00:00-04:00', 3, OPS_AIRPORT_B, 'private', 'Nota inicial', $rateB, 'BB123'));
$afterFlightEdit = $operations->findService($unassignedSvcId);
$flightEvents = $operations->events($unassignedSvcId, 1)['data'];
check($afterFlightEdit['route_changed'] === true && $afterFlightEdit['revision'] === 4 && $afterFlightEdit['flight'] === 'BB123',
    'Flight-only edit marks assigned mission route_changed');
check($flightEvents[0]['event_type'] === 'route_changed' && $flightEvents[0]['changed_fields'] === ['flight'],
    'Flight-only route_changed event records flight');

// Other suites share this database and may leave history that the rollback guard rejects by design.
// Set it aside only inside a transaction that is always rolled back, triggers and schema included.
$unplannedMissions = static fn () => DB::table('apollo_operations_mission_services as ms')
    ->join('apollo_operations_services as svc', static fn ($join) => $join->on('svc.operator_id', '=', 'ms.operator_id')->on('svc.id', '=', 'ms.service_id'))
    ->where('svc.origin', '<>', 'reservation')->select('ms.mission_id');
$incompatibleEvents = static fn () => DB::table('apollo_operations_mission_events')
    ->where(static fn ($query) => $query
        ->whereIn('event_type', ['route_removed', 'reservation_suspended', 'reservation_cancelled', 'reservation_reactivated', 'no_show_recorded'])
        ->orWhereRaw("jsonb_exists_any(changed_fields, array['lead_name','excursion','service_date','shift','lodging','pickup','supplier','details'])")
        ->orWhereRaw("event_type LIKE 'unplanned\\_%'")
        ->orWhereIn('mission_id', $unplannedMissions())
        ->orWhereIn('mission_id', static function ($sub): void {
            $sub->select('id')->from('apollo_operations_missions')->where('service_type', 'excursion')->orWhere('execution_status', 'no_show');
        }));
$incompatibleHistory = static fn (): array => [
    DB::table('apollo_operations_missions')->where('closed', true)->orderBy('id')->pluck('id')->all(),
    $incompatibleEvents()->orderBy('operation_id')->pluck('operation_id')->all(),
    DB::table('apollo_operations_services')->where('service_type', 'excursion')->orderBy('id')->pluck('id')->all(),
    DB::table('apollo_operations_missions')->where('execution_status', 'no_show')->orderBy('id')->pluck('id')->all(),
    DB::table('apollo_operations_services')->where('origin', '<>', 'reservation')->orderBy('id')->pluck('id')->all(),
];
$withCompatibleHistory = static function (callable $test) use ($incompatibleEvents, $incompatibleHistory, $unplannedMissions): void {
    DB::beginTransaction();
    try {
        $unplannedMissionIds = $unplannedMissions()->pluck('mission_id')->all();
        DB::statement('ALTER TABLE apollo_operations_service_costs DISABLE TRIGGER apollo_operations_service_costs_append_only');
        DB::table('apollo_operations_service_costs')->delete();
        DB::statement('ALTER TABLE apollo_operations_service_costs ENABLE TRIGGER apollo_operations_service_costs_append_only');
        DB::statement('ALTER TABLE apollo_operations_mission_events DISABLE TRIGGER apollo_operations_mission_events_append_only');
        $incompatibleEvents()->delete();
        DB::statement('ALTER TABLE apollo_operations_mission_events ENABLE TRIGGER apollo_operations_mission_events_append_only');
        foreach (['mission_stops' => 'immutable', 'regularization_events' => 'append_only', 'regularizations' => 'retain', 'unplanned_services' => 'immutable'] as $table => $trigger) {
            DB::statement("ALTER TABLE apollo_operations_$table DISABLE TRIGGER apollo_operations_{$table}_$trigger");
            DB::table('apollo_operations_'.$table)->when($table === 'mission_stops', static fn ($query) => $query->whereIn('mission_id', $unplannedMissionIds))->delete();
            DB::statement("ALTER TABLE apollo_operations_$table ENABLE TRIGGER apollo_operations_{$table}_$trigger");
        }
        DB::statement('ALTER TABLE apollo_operations_mission_services DISABLE TRIGGER apollo_operations_mission_services_immutable');
        DB::table('apollo_operations_mission_services')->whereIn('service_id', static function ($query): void {
            $query->select('id')->from('apollo_operations_services')->where('service_type', 'excursion')->orWhere('origin', '<>', 'reservation');
        })->delete();
        DB::statement('ALTER TABLE apollo_operations_mission_services ENABLE TRIGGER apollo_operations_mission_services_immutable');
        DB::statement('ALTER TABLE apollo_operations_services DISABLE TRIGGER apollo_operations_services_immutable');
        DB::table('apollo_operations_services')->where('service_type', 'excursion')->orWhere('origin', '<>', 'reservation')->delete();
        DB::statement('ALTER TABLE apollo_operations_services ENABLE TRIGGER apollo_operations_services_immutable');
        DB::statement('ALTER TABLE apollo_operations_missions DISABLE TRIGGER apollo_operations_missions_withdrawn_final');
        DB::statement('ALTER TABLE apollo_operations_missions DISABLE TRIGGER apollo_operations_missions_retain');
        DB::table('apollo_operations_missions')->where('service_type', 'excursion')->orWhereIn('id', $unplannedMissionIds)->delete();
        DB::table('apollo_operations_missions')->where('execution_status', 'no_show')
            ->update(['execution_status' => 'pending', 'no_show_evidence' => null]);
        DB::table('apollo_operations_missions')->where('closed', true)
            ->update(['closed' => false, 'closed_cause' => null, 'closed_scheduled_at' => null]);
        DB::table('apollo_operations_missions')->whereNotNull('driver_id')->update(['driver_id' => null, 'vehicle_id' => null]);
        foreach (['fleet_changes' => 'append_only', 'drivers' => 'retain', 'vehicles' => 'retain'] as $table => $trigger) {
            DB::statement("ALTER TABLE apollo_operations_$table DISABLE TRIGGER apollo_operations_{$table}_$trigger");
            DB::table('apollo_operations_'.$table)->delete();
            DB::statement("ALTER TABLE apollo_operations_$table ENABLE TRIGGER apollo_operations_{$table}_$trigger");
        }
        DB::statement('ALTER TABLE apollo_operations_missions ENABLE TRIGGER apollo_operations_missions_retain');
        DB::statement('ALTER TABLE apollo_operations_missions ENABLE TRIGGER apollo_operations_missions_withdrawn_final');
        check($incompatibleHistory() === [[], [], [], [], []], 'Rollback checks start without incompatible history');
        $test();
    } finally {
        DB::rollBack();
    }
};

$sharedHistory = $incompatibleHistory();
$operationConstraints = static fn (): array => DB::table('pg_constraint')
    ->whereRaw("conrelid IN ('apollo_operations_services'::regclass, 'apollo_operations_missions'::regclass, 'apollo_operations_mission_events'::regclass)")
    ->orderByRaw('conrelid::regclass::text, conname')
    ->selectRaw("conrelid::regclass::text || '.' || conname AS name, pg_get_constraintdef(oid) AS definition")
    ->pluck('definition', 'name')->all();
// Applying and reverting a migration must leave every constraint, its own or not, exactly as it was.
$reapply = static function (object $migration, string $name) use ($operationConstraints): void {
    $previous = $operationConstraints();
    $migration->up();
    $migration->down();
    check($operationConstraints() === $previous, $name.' rollback restores the previous constraints');
    $migration->up();
};
$syncMigration = require $root.'/modules/Apollo/Operations/database/migrations/2026_12_23_000001_sync_all_transfer_routes.php';
$withdrawalMigration = require $root.'/modules/Apollo/Operations/database/migrations/2026_12_24_000002_withdraw_reservation_missions.php';
$excursionServicesMigration = require $root.'/modules/Apollo/Operations/database/migrations/2026_12_25_000001_support_excursion_services.php';
$noShowMigration = require $root.'/modules/Apollo/Operations/database/migrations/2026_12_26_000001_support_mission_no_show.php';
$detailsChangedMigration = require $root.'/modules/Apollo/Operations/database/migrations/2026_12_27_000001_allow_excursion_details_in_changed_fields.php';
$fleetMigration = require $root.'/modules/Apollo/Operations/database/migrations/2026_12_28_000001_create_operations_fleet.php';
$unplannedMigration = require $root.'/modules/Apollo/Operations/database/migrations/2026_12_29_000001_support_unplanned_services.php';
$serviceCostsMigration = require $root.'/modules/Apollo/Operations/database/migrations/2026_12_31_000001_create_operations_service_costs.php';
$chosenCostsMigration = require $root.'/modules/Apollo/Operations/database/migrations/2026_12_31_000002_choose_operations_service_costs.php';
$retainedCostsMigration = require $root.'/modules/Apollo/Operations/database/migrations/2026_12_31_000003_retain_operations_cost_choices.php';
$withCompatibleHistory(function () use ($syncMigration, $withdrawalMigration, $excursionServicesMigration, $noShowMigration, $detailsChangedMigration, $fleetMigration, $unplannedMigration, $serviceCostsMigration, $chosenCostsMigration, $retainedCostsMigration, $unassignedSvcId, $operations, $reapply): void {
    $retainedCostsMigration->down();
    check(! DB::getSchemaBuilder()->hasTable('apollo_operations_cost_repeats') && ! DB::getSchemaBuilder()->hasColumn('apollo_operations_service_costs', 'choice_revision'),
        'Retained choices rollback removes the request table and the link to the choice');
    $chosenCostsMigration->down();
    $serviceCostsMigration->down();
    check(! DB::getSchemaBuilder()->hasTable('apollo_operations_service_costs'), 'Service costs rollback removes its table');
    $unplannedMigration->down();
    check(! DB::getSchemaBuilder()->hasTable('apollo_operations_unplanned_services') && ! DB::getSchemaBuilder()->hasColumn('apollo_operations_services', 'origin'),
        'Unplanned services rollback removes its tables and origin');
    $fleetMigration->down();
    check(! DB::getSchemaBuilder()->hasTable('apollo_operations_drivers') && ! DB::getSchemaBuilder()->hasColumn('apollo_operations_missions', 'driver_id'),
        'Fleet rollback removes its tables and mission columns');
    $detailsChangedMigration->down();
    $noShowMigration->down();
    check(! DB::getSchemaBuilder()->hasColumn('apollo_operations_missions', 'no_show_evidence'), 'No-show rollback removes no_show_evidence');
    $excursionServicesMigration->down();
    check(! DB::getSchemaBuilder()->hasColumn('apollo_operations_services', 'service_type'), 'Excursion operations rollback removes service_type');
    $withdrawalMigration->down();
    $syncMigration->down();
    check(! DB::getSchemaBuilder()->hasColumn('apollo_operations_missions', 'closed'), 'Rollback restores the previous mission schema');
    $syncMigration->up();
    $withdrawalMigration->up();
    $excursionServicesMigration->up();
    $reapply($noShowMigration, 'No-show');
    $reapply($detailsChangedMigration, 'Excursion details');
    $reapply($fleetMigration, 'Fleet');
    $reapply($unplannedMigration, 'Unplanned services');
    $reapply($serviceCostsMigration, 'Service costs');
    $reapply($chosenCostsMigration, 'Chosen service costs');
    $reapply($retainedCostsMigration, 'Retained service cost choices');
    check($operations->events($unassignedSvcId, 1)['data'][0]['changed_fields'] === ['flight'], 'Rollback and reapply preserve flight history');
});

$rollbackMissionId = $afterFlightEdit['mission_id'];
foreach (['closed', 'route_removed', 'lead_name'] as $history) {
    $withCompatibleHistory(function () use ($syncMigration, $withdrawalMigration, $excursionServicesMigration, $noShowMigration, $detailsChangedMigration, $fleetMigration, $unplannedMigration, $serviceCostsMigration, $chosenCostsMigration, $retainedCostsMigration, $rollbackMissionId, $actorUserId, $history): void {
        if ($history === 'closed') {
            DB::table('apollo_operations_missions')->where('id', $rollbackMissionId)
                ->update(['closed' => true, 'closed_cause' => 'route_removed', 'route_changed' => false]);
        } else {
            DB::table('apollo_operations_mission_events')->insert([
                'operator_id'         => OPS_OPERATOR,
                'operation_id'        => (string) Str::uuid(),
                'mission_id'          => $rollbackMissionId,
                'event_type'          => $history === 'route_removed' ? 'route_removed' : 'route_changed',
                'actor_user_id'       => $actorUserId,
                'actor_membership_id' => (string) Str::uuid(),
                'fingerprint'         => str_repeat('0', 64),
                'changed_fields'      => $history === 'lead_name' ? '["lead_name"]' : '[]',
                'after'               => json_encode(['revision' => 5], JSON_THROW_ON_ERROR),
                'occurred_at'         => '2032-01-16T20:00:00Z',
            ]);
        }
        try {
            $retainedCostsMigration->down();
            $chosenCostsMigration->down();
            $serviceCostsMigration->down();
            $unplannedMigration->down();
            $fleetMigration->down();
            $detailsChangedMigration->down();
            $noShowMigration->down();
            $excursionServicesMigration->down();
            $withdrawalMigration->down();
            $syncMigration->down();
            check(false, 'Rollback must reject incompatible operations history: '.$history);
        } catch (QueryException $error) {
            check(str_contains($error->getMessage(), 'Cannot roll back transfer route sync'), 'Rollback reports the incompatible operations history');
        }
    });
}
check($incompatibleHistory() === $sharedHistory && DB::getSchemaBuilder()->hasColumn('apollo_operations_missions', 'closed')
    && DB::getSchemaBuilder()->hasColumn('apollo_operations_services', 'service_type')
    && DB::getSchemaBuilder()->hasColumn('apollo_operations_missions', 'no_show_evidence'),
    'Migration rollback checks leave shared history and schema untouched');

// 6b. Legacy route created without an operations service is backfilled on first reservation edit.
$legacyResId = (string) Str::uuid();
$legacyRouteId = (string) Str::uuid();
$legacySeq = (int) DB::table('apollo_reservation_sequences')->where('operator_id', OPS_OPERATOR)->value('last_number') + 1;
DB::table('apollo_reservation_sequences')->where('operator_id', OPS_OPERATOR)->update(['last_number' => $legacySeq]);
DB::table('apollo_reservations')->insert([
    'operator_id'            => OPS_OPERATOR, 'id' => $legacyResId, 'branch_id' => null,
    'code'                   => 'R-'.str_pad((string) $legacySeq, 6, '0', STR_PAD_LEFT), 'type' => 'transfer',
    'holder_name'            => 'Legacy Route', 'email' => null, 'phone' => null,
    'adults'                 => 2, 'children' => 0, 'infants' => 0, 'language' => null,
    'public_notes'           => null, 'internal_notes' => null, 'source' => 'office',
    'agency_id'              => null, 'contact_id' => null, 'agency_reference' => null,
    'representative_user_id' => null, 'revision' => 1,
]);
DB::table('apollo_reservation_routes')->insert([
    'operator_id'         => OPS_OPERATOR, 'id' => $legacyRouteId, 'reservation_id' => $legacyResId, 'position' => 1,
    'origin_id'           => OPS_AIRPORT, 'destination_id' => OPS_LODGING, 'kind' => 'arrival', 'mode' => 'private',
    'scheduled_at'        => '2032-01-17T18:00:00Z', 'business_date' => '2032-01-17', 'flight' => null,
    'zone_id'             => OPS_ZONE, 'rate_status' => 'authorized', 'rate_id' => OPS_RATE, 'rate_revision' => 1,
    'rate_amount'         => '99.99', 'rate_charge_unit' => 'service', 'rate_currency' => 'USD', 'rate_vehicle' => 'SUV',
    'rate_max_passengers' => 6, 'total_amount' => '99.99', 'total_status' => 'calculated',
]);
check(DB::table('apollo_operations_services')->where('operator_id', OPS_OPERATOR)->where('route_id', $legacyRouteId)->doesntExist(),
    'Pre-existing route initially has no operational service');
$reservations->apply(opsReservationCommand($legacyResId, (string) Str::uuid(), 1, '2032-01-17T15:00:00-04:00'));
$legacySvc = DB::table('apollo_operations_services')->where('operator_id', OPS_OPERATOR)->where('route_id', $legacyRouteId)->first();
check($legacySvc !== null, 'Editing route without service backfills operational service');
$legacyView = $operations->findService((string) $legacySvc->id);
check(count($legacyView['stops']) === 2 && $operations->events((string) $legacySvc->id, 1)['data'][0]['event_type'] === 'mission_created',
    'Backfilled route creates mission, two stops and mission_created event');

$legacyMissionId = $legacyView['mission_id'];
['operation' => $legacyAssignmentOp, 'assignment' => $legacyAssignment] = opsSeedFreeText($legacyMissionId, 1, $actorUserId, 'Legacy Driver', 'Legacy Van');
$legacyEvents = array_column($operations->events((string) $legacySvc->id, 1)['data'], null, 'operation_id');
$legacyEvent = $legacyEvents[$legacyAssignmentOp];
check($legacyEvent['before']['closed'] === false && $legacyEvent['after']['closed'] === false,
    'Legacy mission history defaults both event snapshots to open');
$legacyMissionReplay = $operations->assign($legacyMissionId, $legacyAssignmentOp, 1, $legacyAssignment, null);
check($legacyMissionReplay['revision'] === 2 && $legacyMissionReplay['closed'] === false
    && $legacyMissionReplay['mission_id'] === $legacyMissionId,
    'Legacy mission assignment replays with its original fingerprint and open state');

// 6c. Simultaneous assignment with same expected_revision: one wins, one gets conflict with no losing event.
$assignConn = 'apollo-ops-assign-'.Str::uuid();
$loserOp = (string) Str::uuid();
$assignProc = new Process([PHP_BINARY, __FILE__, 'assign-contender'], input: json_encode([
    'mission_id' => $missionId, 'operation_id' => $loserOp, 'expected_revision' => 1, 'connection' => $assignConn,
], JSON_THROW_ON_ERROR), timeout: 55);
$assignedSvc = null;
$contenderAssignJson = postgresContender($assignProc, $assignConn, function () use (&$assignedSvc, $operations, $missionId, $transportSupplierId): void {
    $assignedSvc = $operations->assign($missionId, (string) Str::uuid(), 1, AssignmentInput::supplier($transportSupplierId, 'Luis', 'Van 9'), 'Servicio urgente');
}, 'transactionid');
check($assignedSvc['revision'] === 2 && json_decode($contenderAssignJson, true, flags: JSON_THROW_ON_ERROR) === ['error' => 'conflict'],
    'Concurrent assignment conflict');
check(DB::table('apollo_operations_mission_events')->where('operation_id', $loserOp)->doesntExist(), 'Losing assignment writes no event');

// 7. Editing assigned reservation triggers route_changed without unassigning; starting in_progress blocks until reviewed.
$reservations->apply(opsReservationCommand($resId, (string) Str::uuid(), 1, '2032-01-15T15:00:00-04:00', 4));
$afterRouteChange = $operations->findService($svcId);
check($afterRouteChange['route_changed'] === true && $afterRouteChange['planning_status'] === 'assigned'
    && $afterRouteChange['assignment']['supplier_id'] === $transportSupplierId && $afterRouteChange['revision'] === 3,
    'Route change sets route_changed and preserves assignment');
try {
    $operations->transition($missionId, (string) Str::uuid(), 3, 'in_progress', null);
    check(false, 'Cannot start mission while route_changed');
} catch (OperationConflict $conflict) {
    check($conflict->errorCode === 'invalid_transition', 'Route changed blocks transition');
}
$routeReviewOpId = (string) Str::uuid();
$reviewed = $operations->reviewRoute($missionId, $routeReviewOpId, 3, 'Hora confirmada con chofer');
check($reviewed['route_changed'] === false && $reviewed['revision'] === 4, 'Route review clears route_changed');
$started = $operations->transition($missionId, (string) Str::uuid(), 4, 'in_progress', null);
check($started['execution_status'] === 'in_progress' && $started['revision'] === 5, 'Transition to in_progress succeeds');

// 8. Editing operational fields while in_progress fails with 409 service_in_progress, while editing notes succeeds!
try {
    $reservations->apply(opsReservationCommand($resId, (string) Str::uuid(), 2, '2032-01-15T16:00:00-04:00', 4));
    check(false, 'Operational change during in_progress must fail');
} catch (ReservationConflict $conflict) {
    check($conflict->errorCode === 'service_in_progress', 'In-progress service rejects schedule edit');
}
try {
    $reservations->apply(opsReservationCommand($resId, (string) Str::uuid(), 2, '2032-01-15T15:00:00-04:00', 4, OPS_AIRPORT, 'private', 'Nota inicial', OPS_RATE, 'AA901'));
    check(false, 'Flight-only change during in_progress must fail');
} catch (ReservationConflict $conflict) {
    check($conflict->errorCode === 'service_in_progress', 'In-progress service rejects flight-only edit');
}
$notesUpdated = $reservations->apply(opsReservationCommand($resId, (string) Str::uuid(), 2, '2032-01-15T15:00:00-04:00', 4, OPS_AIRPORT, 'private', 'Nota corregida en ruta'));
check($notesUpdated['public_notes'] === 'Public Nota corregida en ruta', 'Editing notes while in_progress remains allowed');

// 8b. Reusing an Operations operation_id on Reservations create/edit triggers 23505 -> conflict cleanly, and non-23505 DB errors are not swallowed.
$collideCreateId = $routeReviewOpId;
try {
    $reservations->apply(opsReservationCommand($collideCreateId, $routeReviewOpId, 0, '2032-01-19T10:00:00-04:00'));
    check(false, 'Reusing Operations operation_id on create must return conflict');
} catch (ReservationConflict $conflict) {
    check($conflict->errorCode === 'conflict', 'Operations operation_id collision on reservation create maps to conflict');
}
check(DB::table('apollo_reservations')->where('id', $collideCreateId)->doesntExist()
    && DB::table('apollo_operations_services')->where('reservation_id', $collideCreateId)->doesntExist(),
    'Rolled-back operation_id create collision persists neither reservation nor service');

try {
    $reservations->apply(opsReservationCommand($unassignedEditResId, $routeReviewOpId, 3, '2032-01-16T16:00:00-04:00', 3, OPS_AIRPORT_B, 'private', 'Nota inicial', $rateB, 'CC777'));
    check(false, 'Reusing Operations operation_id on operational edit must return conflict');
} catch (ReservationConflict $conflict) {
    check($conflict->errorCode === 'conflict', 'Operations operation_id collision on route edit maps to conflict');
}
check($operations->findService($unassignedSvcId)['flight'] === 'BB123', 'Rolled-back operation_id edit collision leaves flight unchanged');

// A change reaching RouteSync after removal cannot reopen the closed mission.
$closedReservationId = (string) Str::uuid();
$closedReservation = $reservations->apply(opsReservationCommand(
    $closedReservationId, $closedReservationId, 0, '2032-01-19T10:00:00-04:00',
));
$closedRouteId = $closedReservation['routes'][0]['id'];
$closedServiceId = (string) DB::table('apollo_operations_services')
    ->where('operator_id', OPS_OPERATOR)->where('route_id', $closedRouteId)->value('id');
$removalSync = new RouteSyncRequest(
    OPS_OPERATOR, (string) Str::uuid(), $actorUserId, 'c518f09e-fe26-4bd0-90a9-be1262486314',
    null, $closedReservationId, $closedRouteId, false, [], '2032-01-19T00:00:00+00:00',
    TransferRouteKind::Arrival, RouteWithdrawalCause::RouteRemoved, scheduledAt: '2032-01-19T10:00:00-04:00',
);
check(DB::transaction(fn () => $originalSync->syncRoute($removalSync)), 'Removal sync closes the mission');
$closedService = $operations->findService($closedServiceId);
check($closedService['closed'] === true, 'Mission is closed after removal sync');
$closedEvents = $operations->events($closedServiceId, 1);
$lateSync = new RouteSyncRequest(
    OPS_OPERATOR, (string) Str::uuid(), $actorUserId, 'c518f09e-fe26-4bd0-90a9-be1262486314',
    null, $closedReservationId, $closedRouteId, false, ['flight'], '2032-01-19T00:01:00+00:00',
    TransferRouteKind::Arrival,
);
fails(fn () => DB::transaction(fn () => $originalSync->syncRoute($lateSync)), RouteSyncConflict::class);
check($operations->findService($closedServiceId) === $closedService
    && $operations->events($closedServiceId, 1) === $closedEvents,
    'Rejected sync preserves the closed mission and its event history');

foreach ([
    new RouteSyncRequest('INVALID_OPERATOR', (string) Str::uuid(), 1, (string) Str::uuid(), null, (string) Str::uuid(), (string) Str::uuid(), true, [], '2032-01-19T00:00:00+00:00', TransferRouteKind::Arrival),
    new RouteSyncRequest(OPS_OPERATOR, (string) Str::uuid(), -1, (string) Str::uuid(), null, $unassignedEditResId, $operations->findService($unassignedSvcId)['route_id'], false, ['flight'], '2032-01-19T00:00:00+00:00', TransferRouteKind::Arrival),
] as $badSyncRequest) {
    try {
        DB::transaction(fn () => $originalSync->syncRoute($badSyncRequest));
        check(false, 'Non-23505 SQL violation must not be swallowed by RouteSync');
    } catch (QueryException $error) {
        check($error->getCode() === '23514', 'Non-23505 QueryException propagates unchanged');
    }
}

// 9. Events enrichment: resolved supplier name, own fleet (null), unresolvable supplier (null), batch query.
$unresolvableSupplierId = (string) Str::uuid();
$parties->apply(new PartyCommand(PartyKind::Supplier, null, $unresolvableSupplierId, $unresolvableSupplierId, 0, true, null, ['transport'], null,
    new PartnerDetails('Proveedor Borrable', null, null, null), null));
$unresolvablePartnerId = (int) DB::table('apollo_parties_profiles')
    ->where('operator_id', OPS_OPERATOR)->where('id', $unresolvableSupplierId)->value('partner_id');
$histResId = (string) Str::uuid();
$reservations->apply(opsReservationCommand($histResId, $histResId, 0, '2032-01-18T14:00:00-04:00'));
$histSvcId = (string) DB::table('apollo_operations_services')
    ->where('operator_id', OPS_OPERATOR)->where('reservation_id', $histResId)->value('id');
$histMissionId = $operations->findService($histSvcId)['mission_id'];
$operations->assign($histMissionId, (string) Str::uuid(), 1, opsSpareFleet(), null);
$operations->assign($histMissionId, (string) Str::uuid(), 2, AssignmentInput::supplier($unresolvableSupplierId, null, null), 'Servicio urgente');
$operations->assign($histMissionId, (string) Str::uuid(), 3, AssignmentInput::supplier($transportSupplierId, null, null), 'Servicio urgente');

DB::flushQueryLog();
DB::enableQueryLog();
$histEvents = $operations->events($histSvcId, 1)['data'];
$queries = DB::getQueryLog();
DB::disableQueryLog();
$partyQueries = array_filter($queries, static fn (array $q): bool => str_contains((string) $q['query'], 'apollo_parties_profiles'));
check(count($partyQueries) === 1, 'History events resolve all page supplier names in a single batch query');
check($histEvents[0]['after']['assignment']['supplier_name'] === 'Transporte Activo'
    && $histEvents[0]['before']['assignment']['supplier_name'] === 'Proveedor Borrable'
    && $histEvents[1]['before']['assignment']['supplier_name'] === null
    && array_key_exists('supplier_name', $histEvents[1]['before']['assignment']),
    'Events expose supplier_name for supplier assignments and null for own fleet');

DB::table('partners_partners')->where('id', $unresolvablePartnerId)->update(['account_type' => 'individual']);
$histAfterUnlink = $operations->events($histSvcId, 1)['data'];
check($histAfterUnlink[0]['after']['assignment']['supplier_name'] === 'Transporte Activo'
    && $histAfterUnlink[0]['before']['assignment']['supplier_id'] === $unresolvableSupplierId
    && array_key_exists('supplier_name', $histAfterUnlink[0]['before']['assignment'])
    && $histAfterUnlink[0]['before']['assignment']['supplier_name'] === null,
    'Unresolvable supplier returns null supplier_name while keeping historical supplier_id');

// 10. Per-capability checks (view cannot dispatch/transition; dispatch cannot transition; transition cannot assign).
$capabilitiesRef->capabilities = ['operations.view'];
fails(fn () => $operations->suppliers(), AccessDenied::class);
fails(fn () => $operations->assign($missionId, (string) Str::uuid(), 5, AssignmentInput::ownFleet((string) Str::uuid(), (string) Str::uuid()), 'Motivo'), AccessDenied::class);
fails(fn () => $operations->reviewRoute($missionId, (string) Str::uuid(), 5, null), AccessDenied::class);
fails(fn () => $operations->transition($missionId, (string) Str::uuid(), 5, 'completed', null), AccessDenied::class);
$capabilitiesRef->capabilities = ['operations.dispatch', 'operations.view'];
fails(fn () => $operations->transition($missionId, (string) Str::uuid(), 5, 'completed', null), AccessDenied::class);
$capabilitiesRef->capabilities = ['operations.transition'];
fails(fn () => $operations->suppliers(), AccessDenied::class);
fails(fn () => $operations->assign($missionId, (string) Str::uuid(), 5, AssignmentInput::ownFleet((string) Str::uuid(), (string) Str::uuid()), 'Motivo'), AccessDenied::class);
$capabilitiesRef->capabilities = null;

// 10. Pagination 50 per page + (scheduled_at, id) tie-breaker.
$tiedSvcIds = [];
for ($i = 0; $i < 51; $i++) {
    $rid = (string) Str::uuid();
    $reservations->apply(opsReservationCommand($rid, $rid, 0, '2032-01-20T11:00:00-04:00'));
    $tiedSvcIds[] = (string) DB::table('apollo_operations_services')->where('operator_id', OPS_OPERATOR)->where('reservation_id', $rid)->value('id');
}
sort($tiedSvcIds, SORT_STRING);
$page1 = $operations->listServices('2032-01-20', [], 1);
$page2 = $operations->listServices('2032-01-20', [], 2);
check(count($page1['data']) === 50 && $page1['has_more'] === true, 'Operations daily page 1 returns 50 rows with has_more=true');
check(count($page2['data']) === 1 && $page2['has_more'] === false, 'Operations daily page 2 returns remaining 1 row');
check(array_merge(array_column($page1['data'], 'id'), array_column($page2['data'], 'id')) === $tiedSvcIds,
    'Same scheduled_at breaks ties by service id ascending');

// 11. SQL immutability constraints.
foreach ([
    fn () => DB::table('apollo_operations_mission_events')->where('mission_id', $missionId)->update(['actor_user_id' => 999]),
    fn () => DB::table('apollo_operations_mission_events')->where('mission_id', $missionId)->delete(),
    fn () => DB::table('apollo_operations_services')->where('id', $svcId)->update(['branch_id' => 'branch-x']),
    fn () => DB::table('apollo_operations_services')->where('id', $svcId)->delete(),
    fn () => DB::table('apollo_operations_missions')->where('id', $missionId)->delete(),
    fn () => DB::table('apollo_operations_mission_services')->where('service_id', $svcId)->delete(),
    fn () => DB::table('apollo_operations_mission_stops')->where('service_id', $svcId)->delete(),
] as $statement) {
    try {
        $statement();
        check(false, 'Operations events, services and missions must reject tampering');
    } catch (QueryException $error) {
        check($error->getCode() === '23514', 'Operations append-only SQL trigger');
    }
}

// 12. Suspending, reactivating and cancelling a reservation withdraws and returns its missions.
/** @param list<array{0: ?string, 1: string}> $routes */
$lifecycleCommand = static fn (string $id, int $revision, array $routes, bool $reactivate = false): ReservationCommand => new ReservationCommand(
    $id, $revision === 0 ? $id : (string) Str::uuid(), $revision,
    new ReservationHeaderInput('Titular Vigencia', null, null, 2, 0, 0, [], null, null, null, 'office', null, null, null, false, null),
    array_map(static fn (array $route): ReservationRouteInput => new ReservationRouteInput(
        OPS_AIRPORT, OPS_LODGING, ReservationText::parseInstant($route[1]), 'private', null, RateChoice::authorized(OPS_RATE, 1), $route[0],
    ), $routes),
    reactivate: $reactivate,
);
$setStatus = static fn (string $id, int $revision, ReservationStatus $target): array => $reservations->changeStatus(
    new ReservationStatusCommand($id, (string) Str::uuid(), $revision, $target, 'Motivo sintético'),
);
$routeIds = static fn (array $page): array => array_column($page['data'], 'route_id');
$serviceOf = static fn (string $routeId): array => $operations->findService((string) DB::table('apollo_operations_services')
    ->where('operator_id', OPS_OPERATOR)->where('route_id', $routeId)->value('id'));
$eventTypes = static fn (array $service): array => array_column($operations->events($service['id'], 1)['data'], 'event_type');

$lifeId = (string) Str::uuid();
$life = $reservations->apply($lifecycleCommand($lifeId, 0, [[null, '2032-01-22T09:00:00-04:00'], [null, '2032-01-22T11:00:00-04:00']]));
[$keptRoute, $droppedRoute] = array_column($life['routes'], 'id');
$kept = $serviceOf($keptRoute);
$operations->assign($kept['mission_id'], (string) Str::uuid(), 1, AssignmentInput::supplier($transportSupplierId, 'Chofer previo', null), 'Servicio urgente');
$setStatus($lifeId, 1, ReservationStatus::Suspended);
check($operations->listServices('2032-01-22', [], 1)['data'] === [], 'Suspended services leave the active daily list');
$withdrawn = $operations->listServices('2032-01-22', ['closed' => true], 1)['data'];
check(array_column($withdrawn, 'route_id') === [$keptRoute, $droppedRoute]
    && array_unique(array_column($withdrawn, 'closed_cause')) === ['reservation_suspended']
    && $withdrawn[0]['assignment']['supplier_name'] === 'Transporte Activo' && $withdrawn[1]['assignment'] === null
    && $withdrawn[0]['attention'] === [], 'The withdrawn list shows the cause and the previous assignment');
check($routeIds($operations->listServices('2032-01-22', ['closed' => true, 'planning_status' => 'assigned'], 1)) === [$keptRoute]
    && $routeIds($operations->listServices('2032-01-22', ['closed' => true, 'mode' => 'shared'], 1)) === [], 'Withdrawn services accept the daily filters');
check($eventTypes($withdrawn[0]) === ['reservation_suspended', 'assigned', 'mission_created'], 'Withdrawal keeps the mission history');
try {
    $operations->assign($kept['mission_id'], (string) Str::uuid(), $withdrawn[0]['revision'], AssignmentInput::clear(), null);
    check(false, 'Operations cannot act on a withdrawn mission');
} catch (OperationConflict $conflict) {
    check($conflict->errorCode === 'invalid_transition', 'Withdrawn mission rejects assignment');
}

// Editing while suspended never reaches Operations and does not move the notice to another date.
$editedLife = $reservations->apply($lifecycleCommand($lifeId, 2, [[$keptRoute, '2032-01-23T09:00:00-04:00'], [null, '2032-01-23T12:00:00-04:00']]));
$addedRoute = $editedLife['routes'][1]['id'];
$withoutClock = static fn (array $rows): array => array_map(static fn (array $row): array => array_diff_key($row, ['as_of' => null]), $rows);
check($withoutClock($operations->listServices('2032-01-22', ['closed' => true], 1)['data']) === $withoutClock($withdrawn)
    && $operations->listServices('2032-01-23', [], 1)['data'] === [] && $operations->listServices('2032-01-23', ['closed' => true], 1)['data'] === []
    && DB::table('apollo_operations_services')->where('route_id', $addedRoute)->doesntExist(), 'Editing a suspended reservation leaves Operations untouched');

$reactivatedLife = $reservations->apply($lifecycleCommand($lifeId, 3, [
    [$keptRoute, '2032-01-24T09:00:00-04:00'], [$addedRoute, '2032-01-24T12:00:00-04:00'], [null, '2032-01-24T15:00:00-04:00'],
], true));
$newRoute = $reactivatedLife['routes'][2]['id'];
$returned = $operations->listServices('2032-01-24', [], 1)['data'];
check(array_column($returned, 'route_id') === [$keptRoute, $addedRoute, $newRoute]
    && array_unique(array_column($returned, 'planning_status')) === ['unassigned']
    && array_unique(array_column($returned, 'execution_status')) === ['pending']
    && $returned[0]['mission_id'] === $kept['mission_id'] && $returned[0]['assignment'] === null && $returned[0]['closed_cause'] === null,
    'Reactivation returns the surviving mission unassigned and creates one per added route');
check($eventTypes($returned[0]) === ['reservation_reactivated', 'reservation_suspended', 'assigned', 'mission_created']
    && $eventTypes($returned[1]) === ['mission_created'], 'Reactivation is audited without losing the previous assignment');
$dropped = $serviceOf($droppedRoute);
check($dropped['closed_cause'] === 'route_removed' && $dropped['scheduled_at'] === '2032-01-22T11:00:00-04:00'
    && $eventTypes($dropped) === ['route_removed', 'reservation_suspended', 'mission_created'], 'A route removed while suspended is never reopened');
check($routeIds($operations->listServices('2032-01-22', ['closed' => true], 1)) === [$droppedRoute], 'Returned missions leave the withdrawn list');
DB::table('apollo_operations_missions')->where('id', $dropped['mission_id'])->update(['closed_scheduled_at' => null]);
check($routeIds($operations->listServices('2032-01-22', ['closed' => true], 1)) === [$droppedRoute]
    && ! in_array($droppedRoute, $routeIds($operations->listServices('2032-01-24', ['closed' => true], 1)), true), 'Earlier withdrawals fall back to the route date');

// Suspended then cancelled: the cause becomes definitive and keeps its original date.
$setStatus($lifeId, 4, ReservationStatus::Suspended);
$setStatus($lifeId, 5, ReservationStatus::Cancelled);
$cancelledServices = $operations->listServices('2032-01-24', ['closed' => true], 1)['data'];
check(array_column($cancelledServices, 'route_id') === [$keptRoute, $addedRoute, $newRoute]
    && array_unique(array_column($cancelledServices, 'closed_cause')) === ['reservation_cancelled']
    && array_slice($eventTypes($cancelledServices[1]), 0, 2) === ['reservation_cancelled', 'reservation_suspended'], 'Cancelling a suspended reservation closes its missions for good');
check($serviceOf($droppedRoute)['closed_cause'] === 'route_removed', 'Cancellation preserves an earlier route removal');
$reopenSync = new RouteSyncRequest(
    OPS_OPERATOR, (string) Str::uuid(), $actorUserId, 'c518f09e-fe26-4bd0-90a9-be1262486314', null, $lifeId, $keptRoute, false, [],
    '2032-01-24T00:00:00+00:00', TransferRouteKind::Arrival, isReactivation: true,
);
fails(fn () => DB::transaction(fn () => $originalSync->syncRoute($reopenSync)), RouteSyncConflict::class);

// One started or completed service blocks the whole change.
$busyId = (string) Str::uuid();
$busy = $reservations->apply($lifecycleCommand($busyId, 0, [[null, '2032-01-25T09:00:00-04:00'], [null, '2032-01-25T11:00:00-04:00']]));
$busyMission = $serviceOf($busy['routes'][1]['id'])['mission_id'];
$operations->assign($busyMission, (string) Str::uuid(), 1, opsSpareFleet(), null);
foreach (['in_progress' => 2, 'completed' => 3] as $execution => $revision) {
    $operations->transition($busyMission, (string) Str::uuid(), $revision, $execution, null);
    foreach ([ReservationStatus::Suspended, ReservationStatus::Cancelled] as $target) {
        try {
            $setStatus($busyId, 1, $target);
            check(false, 'A started service must block the change');
        } catch (ReservationConflict $conflict) {
            check($conflict->errorCode === 'service_in_progress', 'Started service conflict');
        }
        check($reservations->find($busyId)['status'] === 'active' && count($reservations->history($busyId, 1)['data']) === 1
            && $operations->listServices('2032-01-25', ['closed' => true], 1)['data'] === []
            && count($operations->listServices('2032-01-25', [], 1)['data']) === 2, 'A blocked change leaves reservation and missions intact');
    }
}

$statuses = $app->make(OperationalStatusDirectory::class);
[$idleRoute, $busyRoute] = array_column($busy['routes'], 'id');
check($statuses->byRouteIds(OPS_OPERATOR, [$idleRoute, $busyRoute, $keptRoute, OPS_LODGING]) == [
    $idleRoute => ['mission' => 'open', 'planning_status' => 'unassigned', 'execution_status' => 'pending'],
    $busyRoute => ['mission' => 'open', 'planning_status' => 'assigned', 'execution_status' => 'completed'],
    $keptRoute => ['mission' => 'withdrawn', 'planning_status' => 'unassigned', 'execution_status' => 'pending'],
], 'Operational states are read in one batch and omit routes without a mission');
check($statuses->byRouteIds('operator-other', [$busyRoute]) === [] && $statuses->byRouteIds(OPS_OPERATOR, []) === [], 'Operational states are isolated by operator');

$missions = DB::table('apollo_operations_missions')->where('operator_id', OPS_OPERATOR);
foreach ([
    fn () => (clone $missions)->where('id', $dropped['mission_id'])->update(['closed' => false, 'closed_cause' => null]),
    fn () => (clone $missions)->where('id', $kept['mission_id'])->update(['closed_cause' => 'reservation_suspended']),
    fn () => (clone $missions)->where('id', $histMissionId)->update(['closed' => true]),
    fn () => (clone $missions)->where('id', $histMissionId)->update(['closed_scheduled_at' => '2032-01-25T00:00:00Z']),
] as $statement) {
    try {
        $statement();
        check(false, 'Withdrawal state must hold in PostgreSQL');
    } catch (QueryException $error) {
        check($error->getCode() === '23514', 'Withdrawal SQL constraint');
    }
}
try {
    $withdrawalMigration->down();
    check(false, 'Rollback must reject withdrawal history');
} catch (QueryException $error) {
    check(str_contains($error->getMessage(), 'Cannot roll back reservation withdrawals'), 'Withdrawal rollback explains its refusal');
}

// 13. Excursion operational services: supplier-only, initial proposal vs operational truth, lifecycle, restore, backfill, concurrency & batching.
$excSupplierA = $excursionSupplierId;
$excSupplierB = (string) Str::uuid();
$parties->apply(new PartyCommand(PartyKind::Supplier, null, $excSupplierB, $excSupplierB, 0, true, null, ['excursion'], null,
    new PartnerDetails('Excursiones B', null, null, null), null));
$excSupplierOther = (string) Str::uuid();
$parties->apply(new PartyCommand(PartyKind::Supplier, null, $excSupplierOther, $excSupplierOther, 0, true, null, ['excursion'], null,
    new PartnerDetails('Excursiones Otra', null, null, null), null));
check(array_column($supplierDirectory->suppliersForService(OPS_OPERATOR, 'excursion'), 'id') === [$excSupplierB, $excSupplierOther, $excSupplierA],
    'SupplierDirectory lists active excursion suppliers sorted by name');

$excursions = $app->make(Excursions::class);
$excursionAId = (string) Str::uuid();
$excursionAShiftId = (string) Str::uuid();
$excursionA = $excursions->applyExcursion(new ExcursionCommand(
    $excursionAId, $excursionAId, 0,
    new ExcursionInput(
        'Ops Excursión A', null, true, 240, true, true, true, 1, 20, [1, 2, 3, 4, 5, 6, 7], [], [],
        [
            ['id' => $excursionAShiftId, 'name' => 'Mañana', 'departure_time' => '09:00', 'active' => true],
            ['id' => null, 'name' => 'Tarde', 'departure_time' => '14:00', 'active' => true],
        ],
        [$excSupplierA, $excSupplierB],
    ),
));
$excursionAShift2Id = $excursionA['shifts'][1]['id'];
$excursionBId = (string) Str::uuid();
$excursionBShiftId = (string) Str::uuid();
$excursions->applyExcursion(new ExcursionCommand(
    $excursionBId, $excursionBId, 0,
    new ExcursionInput(
        'Ops Excursión B', null, true, 180, true, true, true, 1, 20, [1, 2, 3, 4, 5, 6, 7], [], [],
        [['id' => $excursionBShiftId, 'name' => 'Único', 'departure_time' => '10:00', 'active' => true]],
        [$excSupplierOther],
    ),
));

check(array_column($operations->suppliers('excursion', $excursionAId), 'id') === [$excSupplierB, $excSupplierA]
    && array_column($operations->suppliers('excursion', $excursionBId), 'id') === [$excSupplierOther],
    'Operations suppliers filters active excursion suppliers by excursion');

$excResCmd = static fn (
    string $id,
    int $revision,
    string $date,
    string $excId = '',
    string $shift = '',
    ?string $supplier = null,
    ?string $pickupTime = '08:15',
    ?string $pickupLoc = 'Lobby Principal',
    string $notes = 'Nota excursión',
    int $adults = 2,
    bool $reactivate = false,
    ?string $supplierReason = 'Servicio urgente',
): ReservationCommand => new ReservationCommand(
    $id,
    $revision === 0 ? $id : (string) Str::uuid(),
    $revision,
    new ReservationHeaderInput('Titular Excursión', null, '809-555-0177', $adults, 0, 0, [], 'es', $notes, 'Internal '.$notes, 'office', null, null, null, false, null),
    [],
    new ExcursionReservationInput($excId ?: $excursionAId, $date, $shift ?: $excursionAShiftId, OPS_LODGING, $supplier, true, $pickupTime, $pickupLoc, 'Detalle privado', supplierReason: $supplier === null || $reactivate ? null : $supplierReason),
    reactivate: $reactivate,
);

// Atomic rollback when RouteSync fails on excursion reservation.
$app->instance(RouteSync::class, $failingSync);
$rollbackExcResId = (string) Str::uuid();
try {
    $app->make(Reservations::class)->apply($excResCmd($rollbackExcResId, 0, '2032-02-01', supplier: $excSupplierA));
    check(false, 'Excursion RouteSync failure must roll back reservation');
} catch (RuntimeException) {
    check(DB::table('apollo_reservations')->where('id', $rollbackExcResId)->doesntExist()
        && DB::table('apollo_reservation_excursions')->where('reservation_id', $rollbackExcResId)->doesntExist()
        && DB::table('apollo_operations_services')->where('reservation_id', $rollbackExcResId)->doesntExist(),
        'Operations failure rolls back excursion reservation atomically');
}
$app->instance(RouteSync::class, $originalSync);

// Create excursion without supplier -> mission born unassigned; later Reservations sets supplier -> mission takes it.
$noSupExcId = (string) Str::uuid();
$reservations->apply($excResCmd($noSupExcId, 0, '2032-02-02', supplier: null));
$noSupSvc = $operations->listServices('2032-02-02', ['type' => 'excursion'], 1)['data'][0];
check($noSupSvc['type'] === 'excursion' && $noSupSvc['planning_status'] === 'unassigned' && $noSupSvc['assignment'] === null
    && $noSupSvc['excursion_name'] === 'Ops Excursión A' && $noSupSvc['shift_name'] === 'Mañana'
    && $noSupSvc['pickup']['lodging_name'] === 'Ops Hotel' && $noSupSvc['pickup']['time'] === '08:15',
    'Excursion without supplier is born unassigned with full projection');
try {
    $reservations->apply($excResCmd($noSupExcId, 1, '2032-02-02', supplier: $excSupplierA, supplierReason: null));
    throw new RuntimeException('Missing supplier reason accepted');
} catch (ReservationConflict $conflict) {
    check($conflict->errorCode === 'supplier_rate_reason_required' && $operations->findService($noSupSvc['id'])['assignment'] === null, 'A missing reason rolls back both modules');
}
$reservations->apply($excResCmd($noSupExcId, 1, '2032-02-02', supplier: $excSupplierA));
$tookSupSvc = $operations->findService($noSupSvc['id']);
check($tookSupSvc['planning_status'] === 'assigned' && $tookSupSvc['route_changed'] === false
    && $tookSupSvc['assignment']['supplier_id'] === $excSupplierA && $tookSupSvc['revision'] === 2,
    'Unassigned excursion mission takes newly selected supplier from Reservations');
check($operations->events($noSupSvc['id'], 1)['data'][0]['changed_fields'] === ['supplier'],
    'Taking new supplier records supplier in changed_fields');

// Own fleet, transport-only supplier, inactive supplier, or supplier for another excursion are all rejected.
fails(fn () => $operations->assign($tookSupSvc['mission_id'], (string) Str::uuid(), 2, opsSpareFleet(), null), InvalidArgumentException::class);
fails(fn () => $operations->assign($tookSupSvc['mission_id'], (string) Str::uuid(), 2, AssignmentInput::supplier($transportSupplierId, null, null), null), InvalidArgumentException::class);
fails(fn () => $operations->assign($tookSupSvc['mission_id'], (string) Str::uuid(), 2, AssignmentInput::supplier($excSupplierOther, null, null), null), InvalidArgumentException::class);
DB::table('apollo_parties_profiles')->where('operator_id', OPS_OPERATOR)->where('id', $excSupplierB)->update(['active' => false]);
fails(fn () => $operations->assign($tookSupSvc['mission_id'], (string) Str::uuid(), 2, AssignmentInput::supplier($excSupplierB, null, null), null), InvalidArgumentException::class);
DB::table('apollo_parties_profiles')->where('operator_id', OPS_OPERATOR)->where('id', $excSupplierB)->update(['active' => true]);

// DB constraint rejects own assignment on excursion mission.
try {
    DB::table('apollo_operations_missions')->where('operator_id', OPS_OPERATOR)->where('id', $tookSupSvc['mission_id'])
        ->update(['assignment_kind' => 'own', 'supplier_id' => null, 'driver_name' => 'Fake', 'vehicle_label' => 'Van']);
    check(false, 'PostgreSQL must forbid own assignment on excursion mission');
} catch (QueryException $error) {
    check($error->getCode() === '23514', 'Excursion supplier-only SQL constraint holds');
}

// Create excursion WITH supplier -> born assigned; Operations reassigns to B; Reservations changes supplier/excursion -> route_changed without overwriting B!
$excId = (string) Str::uuid();
$reservations->apply($excResCmd($excId, 0, '2032-02-03', supplier: $excSupplierA));
$excSvc = $operations->listServices('2032-02-03', ['type' => 'excursion'], 1)['data'][0];
check($excSvc['planning_status'] === 'assigned' && $excSvc['assignment']['supplier_id'] === $excSupplierA
    && $excSvc['assignment']['supplier_name'] === 'Excursiones Solo', 'Excursion with supplier is born assigned');
$opsReassigned = $operations->assign($excSvc['mission_id'], (string) Str::uuid(), 1, AssignmentInput::supplier($excSupplierB, null, null), 'Servicio urgente');
check($opsReassigned['assignment']['supplier_id'] === $excSupplierB && $reservations->find($excId)['excursion']['supplier_id'] === $excSupplierA,
    'Operations reassigns mission supplier without modifying the reservation');

// Unassign in Operations, then Reservations edits pickup WITHOUT changing supplier -> stays unassigned!
$unassignedExc = $operations->assign($excSvc['mission_id'], (string) Str::uuid(), 2, AssignmentInput::clear(), null);
check($unassignedExc['planning_status'] === 'unassigned', 'Operations can unassign pending excursion');
$reservations->apply($excResCmd($excId, 1, '2032-02-03', supplier: $excSupplierA, pickupTime: '08:20'));
check($operations->findService($excSvc['id'])['planning_status'] === 'unassigned',
    'Reservations edit without supplier change keeps Operations-unassigned mission unassigned');

// Operations assigns B again; Reservations changes reservation to Excursion B + SupplierOther -> mission keeps B with route_changed=true!
$operations->assign($excSvc['mission_id'], (string) Str::uuid(), 4, AssignmentInput::supplier($excSupplierB, null, null), 'Servicio urgente');
$reservations->apply($excResCmd($excId, 2, '2032-02-03', $excursionBId, $excursionBShiftId, $excSupplierOther, '09:15'));
$afterExcChange = $operations->findService($excSvc['id']);
check($afterExcChange['route_changed'] === true && $afterExcChange['assignment']['supplier_id'] === $excSupplierB
    && $afterExcChange['excursion_id'] === $excursionBId && $afterExcChange['shift_name'] === 'Único',
    'Changing excursion and supplier on assigned reservation flags route_changed without overwriting mission supplier');
check($operations->events($excSvc['id'], 1)['data'][0]['changed_fields'] === ['excursion', 'shift', 'pickup', 'supplier'],
    'Excursion change event records changed fields including excursion and supplier');
// Old excursion supplier B is no longer valid for Excursion B!
fails(fn () => $operations->assign($excSvc['mission_id'], (string) Str::uuid(), 6, AssignmentInput::supplier($excSupplierA, null, null), null), InvalidArgumentException::class);
$operations->assign($excSvc['mission_id'], (string) Str::uuid(), 6, AssignmentInput::supplier($excSupplierOther, null, null), 'Servicio urgente');
$operations->transition($excSvc['mission_id'], (string) Str::uuid(), 7, 'in_progress', null);
try {
    $reservations->apply($excResCmd($excId, 3, '2032-02-03', $excursionBId, $excursionBShiftId, $excSupplierOther, '09:30'));
    check(false, 'In-progress excursion must reject pickup edit');
} catch (ReservationConflict $conflict) {
    check($conflict->errorCode === 'service_in_progress', 'In-progress excursion rejects operational edit');
}
check($reservations->apply($excResCmd($excId, 3, '2032-02-03', $excursionBId, $excursionBShiftId, $excSupplierOther, '09:15', notes: 'Nota en vivo'))['public_notes'] === 'Nota en vivo',
    'Notes-only edit succeeds while excursion is in_progress');
$operations->transition($excSvc['mission_id'], (string) Str::uuid(), 8, 'pending', 'Reprogramado');

// Suspend, reactivate (resets to revalidated reservation supplier, NOT previous ops assignment!), restore, and cancel.
// Revert reservation back to Exc A + $excSupplierA first so Ops can override with $excSupplierB before suspending.
$reservations->apply($excResCmd($excId, 4, '2032-02-03', $excursionAId, $excursionAShiftId, $excSupplierA, '08:15', notes: 'Nota en vivo'));
$operations->assign($excSvc['mission_id'], (string) Str::uuid(), 10, AssignmentInput::supplier($excSupplierB, null, null), 'Servicio urgente');
$setStatus($excId, 5, ReservationStatus::Suspended);
check($operations->listServices('2032-02-03', ['type' => 'excursion', 'closed' => true], 1)['data'][0]['closed_cause'] === 'reservation_suspended',
    'Suspended excursion appears in closed operational list');
$reservations->apply($excResCmd($excId, 6, '2032-02-05', $excursionAId, $excursionAShift2Id, $excSupplierA, null, null, 'Nota suspendida'));
check($operations->listServices('2032-02-05', ['type' => 'excursion'], 1)['data'] === [], 'Editing suspended excursion does not touch Operations');
$reservations->apply($excResCmd($excId, 7, '2032-02-06', $excursionAId, $excursionAShift2Id, $excSupplierA, null, null, 'Reactivada', reactivate: true));
$reactivatedExc = $operations->listServices('2032-02-06', ['type' => 'excursion'], 1)['data'][0];
check($reactivatedExc['planning_status'] === 'assigned' && $reactivatedExc['assignment']['supplier_id'] === $excSupplierA,
    'Reactivated excursion starts assigned to revalidated reservation supplier, not pre-suspension override');
check($operations->events($excSvc['id'], 1)['data'][0]['after']['assignment']['supplier_id'] === $excSupplierA,
    'Reactivation event records resulting supplier');
$recovered = $app->make(ServiceCosts::class)->list('2032-02-06', '2032-02-06', $excSupplierA, ['none'], 1)['data'];
check(array_column($recovered, 'cost', 'service_id')[$excSvc['id']]['unrated_reason'] === 'Servicio urgente', 'The recovered supplier keeps its original reason');

// Restore earlier excursion version -> updates Operations (or sets route_changed).
$restoredExc = $reservations->restore(new ReservationRestoreCommand($excId, (string) Str::uuid(), 8, 1, 'Restaurar excursión'));
$afterRestoreExc = $operations->findService($excSvc['id']);
check($afterRestoreExc['route_changed'] === true && $afterRestoreExc['business_date'] === '2032-02-03' && $restoredExc['revision'] === 9,
    'Restoring excursion updates operational service and flags route_changed');
$operations->reviewRoute($excSvc['mission_id'], (string) Str::uuid(), $afterRestoreExc['revision'], 'Confirmado');
$setStatus($excId, 9, ReservationStatus::Cancelled);
check($operations->findService($excSvc['id'])['closed_cause'] === 'reservation_cancelled', 'Cancelling excursion closes mission permanently');

// Legacy excursion without operational service is backfilled on first reservation edit.
$legacyExcResId = (string) Str::uuid();
$legacyExcSeq = (int) DB::table('apollo_reservation_sequences')->where('operator_id', OPS_OPERATOR)->value('last_number') + 1;
DB::table('apollo_reservation_sequences')->where('operator_id', OPS_OPERATOR)->update(['last_number' => $legacyExcSeq]);
DB::table('apollo_reservations')->insert([
    'operator_id'            => OPS_OPERATOR, 'id' => $legacyExcResId, 'branch_id' => null,
    'code'                   => 'R-'.str_pad((string) $legacyExcSeq, 6, '0', STR_PAD_LEFT), 'type' => 'excursion',
    'holder_name'            => 'Legacy Excursion', 'email' => null, 'phone' => '8095550111',
    'adults'                 => 2, 'children' => 0, 'infants' => 0, 'language' => null,
    'public_notes'           => null, 'internal_notes' => null, 'source' => 'office',
    'agency_id'              => null, 'contact_id' => null, 'agency_reference' => null,
    'representative_user_id' => null, 'revision' => 1,
]);
DB::table('apollo_reservation_excursions')->insert([
    'operator_id'             => OPS_OPERATOR, 'reservation_id' => $legacyExcResId,
    'excursion_id'            => $excursionAId, 'excursion_name' => 'Ops Excursión A', 'service_date' => '2032-02-07',
    'shift_id'                => $excursionAShiftId, 'shift_name' => 'Mañana', 'shift_time' => '09:00',
    'lodging_id'              => OPS_LODGING, 'supplier_id' => $excSupplierA, 'details' => null,
    'pickup_time'             => '08:15', 'pickup_location' => 'Lobby', 'pickup_instructions' => null,
    'pickup_configuration_id' => null, 'pickup_configuration_revision' => null,
    'pickup_configured_time'  => null, 'pickup_configured_location' => null,
    'pickup_time_overridden'  => true, 'pickup_location_overridden' => true,
]);
$reservations->apply($excResCmd($legacyExcResId, 1, '2032-02-07', supplier: $excSupplierA, pickupTime: '08:30', supplierReason: null));
$backfilledExc = $operations->listServices('2032-02-07', ['type' => 'excursion'], 1)['data'][0];
check($backfilledExc['reservation_id'] === $legacyExcResId && $backfilledExc['assignment']['supplier_id'] === $excSupplierA,
    'Pre-existing excursion reservation backfills operational service on first edit');

// Concurrent Operations assignment vs Reservations excursion edit.
$raceExcId = (string) Str::uuid();
$reservations->apply($excResCmd($raceExcId, 0, '2032-02-08', supplier: null));
$raceSvc = $operations->listServices('2032-02-08', ['type' => 'excursion'], 1)['data'][0];
$excConn = 'apollo-ops-exc-'.Str::uuid();
$excLoserOp = (string) Str::uuid();
$excProc = new Process([PHP_BINARY, __FILE__, 'assign-contender'], input: json_encode([
    'mission_id'  => $raceSvc['mission_id'], 'operation_id' => $excLoserOp, 'expected_revision' => 1,
    'supplier_id' => $excSupplierA, 'connection' => $excConn,
], JSON_THROW_ON_ERROR), timeout: 55);
$contenderExcJson = postgresContender($excProc, $excConn, function () use ($reservations, $excResCmd, $raceExcId, $excSupplierB): void {
    $reservations->apply($excResCmd($raceExcId, 1, '2032-02-08', supplier: $excSupplierB));
}, 'transactionid');
check(json_decode($contenderExcJson, true, flags: JSON_THROW_ON_ERROR) === ['error' => 'conflict']
    && $operations->findService($raceSvc['id'])['assignment']['supplier_id'] === $excSupplierB,
    'Concurrent reservation edit fences stale Operations assignment');

// Combined list with type filter, mode exclusion, batch query count, and OperationalStatusDirectory.
$mixedTransferId = (string) Str::uuid();
$reservations->apply(new ReservationCommand(
    $mixedTransferId, $mixedTransferId, 0,
    new ReservationHeaderInput('Titular Mixto', null, null, 2, 0, 0, [], 'es', null, null, 'office', null, null, null, false, null),
    [new ReservationRouteInput(OPS_AIRPORT, OPS_LODGING, ReservationText::parseInstant('2032-02-08T09:00:00-04:00'), 'private', null, RateChoice::pending())],
));
DB::flushQueryLog();
DB::enableQueryLog();
$mixed = $operations->listServices('2032-02-08', [], 1)['data'];
$listQueries = DB::getQueryLog();
DB::disableQueryLog();
$catalogQueries = array_filter($listQueries, static fn (array $q): bool => str_contains((string) $q['query'], 'apollo_catalog_places'));
check(count($catalogQueries) <= 2 && array_column($mixed, 'type') === ['excursion', 'transfer'],
    'Mixed daily list sorts excursions and transfers together without per-row catalog queries');
check(array_column($operations->listServices('2032-02-08', ['type' => 'excursion'], 1)['data'], 'type') === ['excursion']
    && array_column($operations->listServices('2032-02-08', ['type' => 'transfer'], 1)['data'], 'type') === ['transfer']
    && array_column($operations->listServices('2032-02-08', ['mode' => 'private'], 1)['data'], 'type') === ['transfer'],
    'Type and mode filters separate transfers and excursions');
check($statuses->byExcursionReservationIds(OPS_OPERATOR, [$raceExcId, $excId]) == [
    $raceExcId => ['mission' => 'open', 'planning_status' => 'assigned', 'execution_status' => 'pending'],
    $excId     => ['mission' => 'withdrawn', 'planning_status' => 'assigned', 'execution_status' => 'pending'],
], 'OperationalStatusDirectory batch-loads excursion operational states');

// New excursion migration rollback refuses when excursion operational data exists.
try {
    $excursionServicesMigration->down();
    check(false, 'Excursion migration rollback must refuse once excursion services exist');
} catch (QueryException $error) {
    check(str_contains($error->getMessage(), 'Cannot roll back excursion operations support'), 'Excursion rollback explains its refusal');
}

// Editing only excursion details marks route_changed with ['details'] (never storing details text in mission events); unchanged edit creates no event; all 8 fields fit CHECK (1..8).
$detailsResId = (string) Str::uuid();
$detailsCmd = static fn (int $revision, string $details, string $date = '2032-02-09', ?string $supplier = null): ReservationCommand => new ReservationCommand(
    $detailsResId,
    $revision === 0 ? $detailsResId : (string) Str::uuid(),
    $revision,
    new ReservationHeaderInput('Titular Detalles', null, '809-555-0188', 2, 0, 0, [], 'es', null, null, 'office', null, null, null, false, null),
    [],
    new ExcursionReservationInput($excursionAId, $date, $excursionAShiftId, OPS_LODGING, $supplier ?? $excSupplierA, true, '08:15', 'Lobby Principal', $details, supplierReason: 'Servicio urgente'),
);
$reservations->apply($detailsCmd(0, 'DETALLE-PRIVADO-INICIAL'));
$detailsSvc = $operations->listServices('2032-02-09', ['type' => 'excursion'], 1)['data'][0];
$reservations->apply($detailsCmd(1, 'DETALLE-PRIVADO-EDITADO-PII'));
$afterDetailsOnly = $operations->findService($detailsSvc['id']);
$detailsEvents = $operations->events($detailsSvc['id'], 1)['data'];
check($afterDetailsOnly['route_changed'] === true && $afterDetailsOnly['details'] === 'DETALLE-PRIVADO-EDITADO-PII'
    && $detailsEvents[0]['event_type'] === 'route_changed'
    && $detailsEvents[0]['changed_fields'] === ['details']
    && ! str_contains(json_encode($detailsEvents, JSON_THROW_ON_ERROR), 'DETALLE-PRIVADO-EDITADO-PII'),
    'Editing only excursion details flags route_changed with details field name only');
$operations->reviewRoute($detailsSvc['mission_id'], (string) Str::uuid(), $afterDetailsOnly['revision'], 'Detalles revisados');
$eventsBeforeNoop = count($operations->events($detailsSvc['id'], 1)['data']);
$reservations->apply($detailsCmd(2, 'DETALLE-PRIVADO-EDITADO-PII'));
$afterNoopDetails = $operations->findService($detailsSvc['id']);
check($afterNoopDetails['route_changed'] === false
    && count($operations->events($detailsSvc['id'], 1)['data']) === $eventsBeforeNoop,
    'Editing excursion without changing details or other fields produces no route_changed event');

// All 8 excursion fields changed simultaneously pass CHECK 1..8.
$reservations->apply(new ReservationCommand(
    $detailsResId, (string) Str::uuid(), 3,
    new ReservationHeaderInput('Titular Detalles', null, '809-555-0188', 3, 0, 0, [], 'es', null, null, 'office', null, null, null, false, null),
    [],
    new ExcursionReservationInput($excursionBId, '2032-02-11', $excursionBShiftId, null, $excSupplierOther, true, '09:30', 'Muelle Norte', 'DETALLE-8-CAMPOS', supplierReason: 'Servicio urgente'),
));
$all8Events = $operations->events($detailsSvc['id'], 1)['data'];
check(count($all8Events[0]['changed_fields']) === 8
    && in_array('details', $all8Events[0]['changed_fields'], true),
    'Editing all 8 excursion fields records all 8 names cleanly');
try {
    $detailsChangedMigration->down();
    check(false, 'Details migration rollback must refuse once details history exists');
} catch (QueryException $error) {
    check(str_contains($error->getMessage(), 'Cannot roll back excursion details change tracking'), 'Details rollback explains its refusal');
}

// 14. No-show: transfer & excursion, permissions, idempotency, Reservations 409 lock, correction keeping immutable history, race vs cancel, SQL guards.
$clockRef->now = new DateTimeImmutable('2032-01-29T15:00:00-04:00');
$noShowTransferId = (string) Str::uuid();
$noShowTransfer = $reservations->apply(opsReservationCommand($noShowTransferId, $noShowTransferId, 0, '2032-01-29T14:00:00-04:00'));
$noShowTransferSvc = $operations->listServices('2032-01-29', ['type' => 'transfer'], 1)['data'][0];
$noShowTransferMission = $noShowTransferSvc['mission_id'];

$noShowSampleInput = NoShowInput::create(
    '2032-01-29T14:00:00-04:00',
    '2032-01-29T14:22:00-04:00',
    [
        ['channel' => 'phone', 'attempted_at' => '2032-01-29T14:05:00-04:00', 'result' => 'no_answer'],
        ['channel' => 'whatsapp', 'attempted_at' => '2032-01-29T14:18:00-04:00', 'result' => 'left_message'],
    ],
    'SENTINEL-MOTIVO-NO-SHOW-PRIVADO',
);

// Unassigned mission cannot become no_show.
try {
    $operations->recordNoShow($noShowTransferMission, (string) Str::uuid(), 1, $noShowSampleInput);
    check(false, 'Unassigned mission must reject no-show');
} catch (OperationConflict $conflict) {
    check($conflict->errorCode === 'invalid_transition', 'Unassigned mission returns invalid_transition on no-show');
}

// Assign, trigger route_changed -> rejected until route reviewed.
$operations->assign($noShowTransferMission, (string) Str::uuid(), 1, opsSpareFleet(), null);
$noShowTransfer = $reservations->apply(opsReservationCommand($noShowTransferId, (string) Str::uuid(), 1, '2032-01-29T14:00:00-04:00', 3));
try {
    $operations->recordNoShow($noShowTransferMission, (string) Str::uuid(), 3, $noShowSampleInput);
    check(false, 'Route-changed mission must reject no-show');
} catch (OperationConflict $conflict) {
    check($conflict->errorCode === 'invalid_transition', 'Route-changed mission returns invalid_transition on no-show');
}
$operations->reviewRoute($noShowTransferMission, (string) Str::uuid(), 3, 'Revisado antes de no-show');

// Capability checks: view and transition-only cannot recordNoShow; only dispatch can.
foreach ([['operations.view'], ['operations.transition']] as $caps) {
    $capabilitiesRef->capabilities = $caps;
    fails(fn () => $operations->recordNoShow($noShowTransferMission, (string) Str::uuid(), 4, $noShowSampleInput), AccessDenied::class);
}
$capabilitiesRef->capabilities = ['operations.dispatch', 'operations.view'];

// Record no-show from pending (assigned, !route_changed) with idempotent replay and conflict check.
$noShowOpId = (string) Str::uuid();
$markedNoShow = $operations->recordNoShow($noShowTransferMission, $noShowOpId, 4, $noShowSampleInput);
check($markedNoShow['execution_status'] === 'no_show'
    && $markedNoShow['attention'] === []
    && $markedNoShow['no_show']['wait_minutes'] === 22
    && $markedNoShow['no_show']['recorded_at'] === '2032-01-29T15:00:00-04:00'
    && count($markedNoShow['no_show']['contact_attempts']) === 2
    && $markedNoShow['no_show']['reason'] === 'SENTINEL-MOTIVO-NO-SHOW-PRIVADO',
    'Assigned pending mission transitions to no_show with structured evidence and injected clock recorded_at');
check($operations->recordNoShow($noShowTransferMission, $noShowOpId, 4, $noShowSampleInput) == $markedNoShow,
    'No-show replay returns identical snapshot');
try {
    $operations->recordNoShow(
        $noShowTransferMission,
        $noShowOpId,
        4,
        NoShowInput::create('2032-01-29T14:00:00-04:00', '2032-01-29T14:22:00-04:00', [['channel' => 'phone', 'attempted_at' => '2032-01-29T14:05:00-04:00', 'result' => 'no_answer']], 'Motivo distinto'),
    );
    check(false, 'Altered no-show replay must conflict');
} catch (OperationConflict $conflict) {
    check($conflict->errorCode === 'conflict', 'Altered no-show replay returns conflict');
}
check(array_column($operations->listServices('2032-01-29', ['execution_status' => 'no_show'], 1)['data'], 'id') === [$noShowTransferSvc['id']],
    'Operations list filters by execution_status=no_show');

// While in no_show: Reservations cannot suspend, cancel, edit operational fields, restore or reactivate; OperationalStatusDirectory exposes only execution_status=no_show.
$capabilitiesRef->capabilities = null;
foreach ([ReservationStatus::Suspended, ReservationStatus::Cancelled] as $target) {
    try {
        $setStatus($noShowTransferId, $noShowTransfer['revision'], $target);
        check(false, 'Reservation with no_show mission must reject '.$target->value);
    } catch (ReservationConflict $conflict) {
        check($conflict->errorCode === 'service_in_progress', 'No-show blocks reservation '.$target->value.' with service_in_progress');
    }
}
try {
    $reservations->apply(opsReservationCommand($noShowTransferId, (string) Str::uuid(), $noShowTransfer['revision'], '2032-01-29T16:00:00-04:00', 3));
    check(false, 'Reservation with no_show mission must reject schedule edit');
} catch (ReservationConflict $conflict) {
    check($conflict->errorCode === 'service_in_progress', 'No-show blocks operational reservation edit');
}
try {
    $reservations->restore(new ReservationRestoreCommand($noShowTransferId, (string) Str::uuid(), $noShowTransfer['revision'], 1, 'Intento retroactivo'));
    check(false, 'Reservation with no_show mission must reject restore');
} catch (ReservationConflict $conflict) {
    check($conflict->errorCode === 'service_in_progress', 'No-show blocks retroactive restore');
}
$reactivateNoShowSync = new RouteSyncRequest(
    OPS_OPERATOR, (string) Str::uuid(), $actorUserId, 'c518f09e-fe26-4bd0-90a9-be1262486314', null, $noShowTransferId,
    $noShowTransfer['routes'][0]['id'], false, [], '2032-01-29T15:00:00+00:00', TransferRouteKind::Arrival, isReactivation: true,
);
try {
    DB::transaction(fn () => $originalSync->syncRoute($reactivateNoShowSync));
    check(false, 'Direct reactivation sync must never reopen a no_show mission');
} catch (RouteSyncConflict|OperationalServiceInProgress) {
    check($operations->findService($noShowTransferSvc['id'])['execution_status'] === 'no_show', 'No-show survives rejected reactivation');
}
check($statuses->byRouteIds(OPS_OPERATOR, [$noShowTransfer['routes'][0]['id']]) === [
    $noShowTransfer['routes'][0]['id'] => ['mission' => 'open', 'planning_status' => 'assigned', 'execution_status' => 'no_show'],
], 'OperationalStatusDirectory exposes execution_status=no_show without evidence or reason');
$resVoucherJson = json_encode($app->make(Vouchers::class)->preview($noShowTransferId), JSON_THROW_ON_ERROR);
check(! str_contains($resVoucherJson, 'SENTINEL-MOTIVO-NO-SHOW-PRIVADO') && ! str_contains($resVoucherJson, 'no_show'),
    'Reservation voucher never contains no-show state, evidence, or reason');

// Correction from no_show: transition-only gets 403; dispatch without reason gets 422; dispatch -> completed gets 409; dispatch -> pending/in_progress with reason succeeds while preserving history!
$capabilitiesRef->capabilities = ['operations.transition'];
fails(fn () => $operations->transition($noShowTransferMission, (string) Str::uuid(), 5, 'pending', 'Sin despacho'), AccessDenied::class);
fails(fn () => $operations->transition($noShowTransferMission, (string) Str::uuid(), 5, 'in_progress', 'Sin despacho'), AccessDenied::class);
$capabilitiesRef->capabilities = ['operations.dispatch', 'operations.view'];
fails(fn () => $operations->transition($noShowTransferMission, (string) Str::uuid(), 5, 'pending', null), InvalidArgumentException::class);
try {
    $operations->transition($noShowTransferMission, (string) Str::uuid(), 5, 'completed', 'Directo a completado');
    check(false, 'Cannot transition directly from no_show to completed');
} catch (OperationConflict $conflict) {
    check($conflict->errorCode === 'invalid_transition', 'no_show -> completed rejected with invalid_transition');
}

$correctedPending = $operations->transition($noShowTransferMission, (string) Str::uuid(), 5, 'pending', 'Pasajero localizado antes de salir');
check($correctedPending['execution_status'] === 'pending' && $correctedPending['no_show'] === null && $correctedPending['revision'] === 6,
    'Dispatch corrects no_show -> pending with reason and clears active no_show block');
// Replaying original no_show operation_id still yields the recorded no_show snapshot!
check($operations->recordNoShow($noShowTransferMission, $noShowOpId, 4, $noShowSampleInput)['execution_status'] === 'no_show',
    'Original no_show replay remains stable after correction');
$noShowEventsAfterCorrection = $operations->events($noShowTransferSvc['id'], 1)['data'];
check($noShowEventsAfterCorrection[0]['event_type'] === 'execution_transition'
    && $noShowEventsAfterCorrection[0]['before']['execution_status'] === 'no_show'
    && $noShowEventsAfterCorrection[0]['after']['execution_status'] === 'pending'
    && $noShowEventsAfterCorrection[1]['event_type'] === 'no_show_recorded'
    && $noShowEventsAfterCorrection[1]['occurred_at'] === '2032-01-29T19:00:00+00:00'
    && $noShowEventsAfterCorrection[1]['reason'] === 'SENTINEL-MOTIVO-NO-SHOW-PRIVADO'
    && $noShowEventsAfterCorrection[1]['evidence']['wait_minutes'] === 22
    && count($noShowEventsAfterCorrection[1]['evidence']['contact_attempts']) === 2,
    'Immutable mission history retains no_show evidence, injected clock occurred_at, and reason after correction');

// Transition from in_progress -> no_show -> in_progress (correction) -> completed, and verify completed cannot become no_show.
$capabilitiesRef->capabilities = null;
$operations->transition($noShowTransferMission, (string) Str::uuid(), 6, 'in_progress', null);
$noShowFromLive = $operations->recordNoShow($noShowTransferMission, (string) Str::uuid(), 7, $noShowSampleInput);
check($noShowFromLive['execution_status'] === 'no_show' && $noShowFromLive['revision'] === 8, 'in_progress -> no_show succeeds');
$correctedInProgress = $operations->transition($noShowTransferMission, (string) Str::uuid(), 8, 'in_progress', 'Se ubicó al pasajero en lobby');
check($correctedInProgress['execution_status'] === 'in_progress' && $correctedInProgress['revision'] === 9, 'no_show -> in_progress succeeds');
$operations->transition($noShowTransferMission, (string) Str::uuid(), 9, 'completed', null);
try {
    $operations->recordNoShow($noShowTransferMission, (string) Str::uuid(), 10, $noShowSampleInput);
    check(false, 'Completed mission must reject no_show');
} catch (OperationConflict $conflict) {
    check($conflict->errorCode === 'invalid_transition', 'Completed mission rejects no_show');
}

// Excursion service no-show + OperationalStatusDirectory + withdrawn mission cannot become no_show.
$noShowExcId = (string) Str::uuid();
$reservations->apply($excResCmd($noShowExcId, 0, '2032-01-29', supplier: $excSupplierA, pickupTime: '13:30'));
$noShowExcSvc = $operations->listServices('2032-01-29', ['type' => 'excursion'], 1)['data'][0];
$excNoShowInput = NoShowInput::create(
    '2032-01-29T13:30:00-04:00',
    '2032-01-29T13:50:00-04:00',
    [['channel' => 'agency', 'attempted_at' => '2032-01-29T13:40:00-04:00', 'result' => 'contacted']],
    'Agencia confirmó que no abordó',
);
$excMarkedNoShow = $operations->recordNoShow($noShowExcSvc['mission_id'], (string) Str::uuid(), 1, $excNoShowInput);
check($excMarkedNoShow['type'] === 'excursion' && $excMarkedNoShow['execution_status'] === 'no_show'
    && $excMarkedNoShow['no_show']['wait_minutes'] === 20,
    'Excursion mission transitions to no_show');
check($statuses->byExcursionReservationIds(OPS_OPERATOR, [$noShowExcId]) === [
    $noShowExcId => ['mission' => 'open', 'planning_status' => 'assigned', 'execution_status' => 'no_show'],
], 'OperationalStatusDirectory reports excursion no_show without evidence');

$withdrawnNoShowResId = (string) Str::uuid();
$reservations->apply(opsReservationCommand($withdrawnNoShowResId, $withdrawnNoShowResId, 0, '2032-01-29T14:00:00-04:00'));
$withdrawnNoShowSvc = array_values(array_filter(
    $operations->listServices('2032-01-29', ['type' => 'transfer'], 1)['data'],
    static fn (array $row): bool => $row['reservation_id'] === $withdrawnNoShowResId,
))[0];
$operations->assign($withdrawnNoShowSvc['mission_id'], (string) Str::uuid(), 1, opsSpareFleet(), null);
$setStatus($withdrawnNoShowResId, 1, ReservationStatus::Cancelled);
try {
    $operations->recordNoShow($withdrawnNoShowSvc['mission_id'], (string) Str::uuid(), 3, $noShowSampleInput);
    check(false, 'Withdrawn mission must reject no_show');
} catch (OperationConflict $conflict) {
    check($conflict->errorCode === 'invalid_transition', 'Withdrawn mission rejects no_show');
}

// Race condition: concurrent no-show vs reservation cancellation (both winner directions).
$raceNsResId1 = (string) Str::uuid();
$reservations->apply(opsReservationCommand($raceNsResId1, $raceNsResId1, 0, '2032-01-29T14:00:00-04:00'));
$raceNsSvc1 = array_values(array_filter(
    $operations->listServices('2032-01-29', ['type' => 'transfer'], 1)['data'],
    static fn (array $row): bool => $row['reservation_id'] === $raceNsResId1,
))[0];
$operations->assign($raceNsSvc1['mission_id'], (string) Str::uuid(), 1, opsSpareFleet(), null);
$cancelConn = 'apollo-ops-ns-cancel-'.Str::uuid();
$cancelProc = new Process([PHP_BINARY, __FILE__, 'cancel-contender'], input: json_encode([
    'reservation_id'    => $raceNsResId1, 'operation_id' => (string) Str::uuid(),
    'expected_revision' => 1, 'connection' => $cancelConn,
], JSON_THROW_ON_ERROR), timeout: 55);
$cancelRaceJson = postgresContender($cancelProc, $cancelConn, function () use ($operations, $raceNsSvc1, $noShowSampleInput): void {
    $operations->recordNoShow($raceNsSvc1['mission_id'], (string) Str::uuid(), 2, $noShowSampleInput);
}, 'transactionid');
check(json_decode($cancelRaceJson, true, flags: JSON_THROW_ON_ERROR) === ['error' => 'service_in_progress']
    && $operations->findService($raceNsSvc1['id'])['execution_status'] === 'no_show'
    && $reservations->find($raceNsResId1)['status'] === 'active',
    'When no-show wins the race, concurrent reservation cancellation gets service_in_progress');

$raceNsResId2 = (string) Str::uuid();
$reservations->apply(opsReservationCommand($raceNsResId2, $raceNsResId2, 0, '2032-01-29T14:00:00-04:00'));
$raceNsSvc2 = array_values(array_filter(
    $operations->listServices('2032-01-29', ['type' => 'transfer'], 1)['data'],
    static fn (array $row): bool => $row['reservation_id'] === $raceNsResId2,
))[0];
$operations->assign($raceNsSvc2['mission_id'], (string) Str::uuid(), 1, opsSpareFleet(), null);
$nsConn = 'apollo-ops-cancel-ns-'.Str::uuid();
$nsProc = new Process([PHP_BINARY, __FILE__, 'no-show-contender'], input: json_encode([
    'mission_id'        => $raceNsSvc2['mission_id'], 'operation_id' => (string) Str::uuid(),
    'expected_revision' => 2, 'connection' => $nsConn, 'now' => '2032-01-29T15:00:00-04:00',
    'arrived_at'        => '2032-01-29T14:00:00-04:00', 'wait_ended_at' => '2032-01-29T14:20:00-04:00',
    'attempted_at'      => '2032-01-29T14:05:00-04:00',
], JSON_THROW_ON_ERROR), timeout: 55);
$nsRaceJson = postgresContender($nsProc, $nsConn, function () use ($setStatus, $raceNsResId2): void {
    $setStatus($raceNsResId2, 1, ReservationStatus::Cancelled);
}, 'transactionid');
check(in_array(json_decode($nsRaceJson, true, flags: JSON_THROW_ON_ERROR)['error'] ?? null, ['conflict', 'invalid_transition'], true)
    && $reservations->find($raceNsResId2)['status'] === 'cancelled'
    && $operations->findService($raceNsSvc2['id'])['closed'] === true,
    'When cancellation wins the race, concurrent no-show gets 409 conflict');

// SQL constraint guards for no_show_evidence & rollback refusal when no-show data exists.
try {
    DB::table('apollo_operations_missions')->where('operator_id', OPS_OPERATOR)->where('id', $raceNsSvc1['mission_id'])
        ->update(['no_show_evidence' => null]);
    check(false, 'PostgreSQL must require no_show_evidence when execution_status=no_show');
} catch (QueryException $error) {
    check($error->getCode() === '23514', 'no_show_evidence SQL invariant holds');
}
$closeAs = static fn (string $status): int => DB::table('apollo_operations_missions')
    ->where('operator_id', OPS_OPERATOR)->where('id', $raceNsSvc1['mission_id'])
    ->update([
        'closed'           => true, 'closed_cause' => 'route_removed', 'route_changed' => false, 'execution_status' => $status,
        'no_show_evidence' => $status === 'no_show' ? '{}' : null,
    ]);
foreach (['no_show', 'in_progress', 'completed'] as $status) {
    try {
        $closeAs($status);
        check(false, 'PostgreSQL must reject a withdrawn mission in '.$status);
    } catch (QueryException $error) {
        check($error->getCode() === '23514' && str_contains($error->getMessage(), 'apollo_operations_missions_closed_check'), 'Withdrawn missions stay pending: '.$status);
    }
}
DB::beginTransaction();
check($closeAs('pending') === 1, 'A pending mission can still be withdrawn');
DB::rollBack();
try {
    $noShowMigration->down();
    check(false, 'No-show migration rollback must refuse once no-show data exists');
} catch (QueryException $error) {
    check(str_contains($error->getMessage(), 'Cannot roll back no-show operations support'), 'No-show rollback explains its refusal');
}

// 15. Own fleet: history, eligibility, validated assignment, races and compatibility.
// The list checks below count active drivers, so the spare ones leave that list first.
DB::table('apollo_operations_drivers')->where('operator_id', OPS_OPERATOR)->where('name', 'Comodín')->update(['active' => false]);
$capabilitiesRef->capabilities = null;
$clockRef->now = new DateTimeImmutable('2032-01-19T08:00:00-04:00');
$saveDriver = static function (array $overrides = [], ?string $id = null, int $revision = 0, ?string $operation = null) use ($fleet): array {
    $operation ??= (string) Str::uuid();

    return $fleet->apply(new FleetCommand($id ?? $operation, $operation, $revision, new DriverInput(...[
        'name'             => 'Ana Chofer', 'phone' => '809-555-0101', 'languages' => ['es', 'en'],
        'licenseExpiresOn' => '2032-12-31', 'active' => true, 'unavailability' => [], ...$overrides,
    ])));
};
$saveVehicle = static function (array $overrides = [], ?string $id = null, int $revision = 0, ?string $operation = null) use ($fleet): array {
    $operation ??= (string) Str::uuid();

    return $fleet->apply(new FleetCommand($id ?? $operation, $operation, $revision, new VehicleInput(...[
        'name'            => 'Ficha 07', 'plate' => 'A-123456', 'vehicleType' => 'Van', 'passengerCapacity' => 6,
        'luggageCapacity' => null, 'active' => true, 'unavailability' => [], ...$overrides,
    ])));
};
$conflicts = static function (callable $work, string $code, string $message): void {
    try {
        $work();
    } catch (OperationConflict $conflict) {
        check($conflict->errorCode === $code, $message.' (received '.$conflict->errorCode.')');

        return;
    }
    check(false, $message);
};
$bookMission = static function (string $instant, int $adults = 2) use ($reservations, $operations): array {
    $id = (string) Str::uuid();
    $reservations->apply(opsReservationCommand($id, $id, 0, $instant, $adults));

    return ['reservation' => $id, ...$operations->findService((string) DB::table('apollo_operations_services')
        ->where('operator_id', OPS_OPERATOR)->where('reservation_id', $id)->value('id'))];
};
$assignFleet = static fn (array $service, string $driver, string $vehicle, ?string $reason = null, ?string $operation = null, bool $accept = false): array => $operations->assign(
    $service['mission_id'], $operation ?? (string) Str::uuid(), $service['revision'], AssignmentInput::ownFleet($driver, $vehicle), $reason, $accept);
$optionOf = static fn (array $service, string $kind, string $id): array => array_column($operations->resources($service['mission_id'])[$kind], null, 'id')[$id];

// 15a. Append-only history, idempotent retry, stale revision, search and database guards.
$driverOperation = (string) Str::uuid();
$driverA = $saveDriver(operation: $driverOperation);
check($driverA['id'] === $driverOperation && $driverA['revision'] === 1 && $driverA['languages'] === ['en', 'es'], 'Driver is created from its operation id');
check($saveDriver(operation: $driverOperation) == $driverA, 'Identical driver retry returns the original result');
$conflicts(fn () => $saveDriver(['name' => 'Otro'], operation: $driverOperation), 'conflict', 'Altered driver retry conflicts');
$conflicts(fn () => $saveVehicle(operation: $driverOperation), 'conflict', 'An operation id cannot be reused by a vehicle');
$driverA = $saveDriver(['phone' => null], $driverA['id'], 1);
$conflicts(fn () => $saveDriver([], $driverA['id'], 1), 'conflict', 'Stale driver revision conflicts');
fails(fn () => $saveDriver([], (string) Str::uuid(), 1), OperationNotFound::class);
$vehicleA = $saveVehicle();
fails(fn () => $fleet->find(FleetKind::Vehicle, $driverA['id']), OperationNotFound::class);
$driverHistory = $fleet->history(FleetKind::Driver, $driverA['id'], 1)['data'];
check(array_column(array_column($driverHistory, 'after'), 'revision') === [2, 1] && $driverHistory[1]['before'] === null
    && $driverHistory[0]['before']['phone'] === '809-555-0101' && $driverHistory[0]['after']['phone'] === null
    && array_unique(array_column($driverHistory, 'occurred_at')) === ['2032-01-19T12:00:00+00:00']
    && $driverHistory[0]['actor_name'] === 'Ops Integration Actor', 'Driver history keeps both versions the visible author and the injected clock');
$inactiveDriver = $saveDriver(['name' => 'Ángel Inactivo', 'active' => false]);
check(array_column($fleet->list(FleetKind::Driver, ['q' => 'angel'], 1)['data'], 'id') === [$inactiveDriver['id']], 'Search ignores accents and case');
check(array_column($fleet->list(FleetKind::Driver, ['active' => true], 1)['data'], 'id') === [$driverA['id']], 'Active filter excludes inactive drivers');
check(array_column($fleet->list(FleetKind::Vehicle, ['q' => 'a-1234'], 1)['data'], 'id') === [$vehicleA['id']], 'Vehicles are searchable by plate');
foreach (['DELETE FROM apollo_operations_drivers', 'DELETE FROM apollo_operations_vehicles', 'DELETE FROM apollo_operations_fleet_changes',
    "UPDATE apollo_operations_fleet_changes SET fingerprint = repeat('a', 64)"] as $statement) {
    fails(fn () => DB::transaction(fn () => DB::statement($statement)), QueryException::class);
}

$capabilitiesRef->capabilities = ['operations.view'];
fails(fn () => $saveDriver(), AccessDenied::class);
$redactedDriverA = $fleet->find(FleetKind::Driver, $driverA['id']);
check(! array_key_exists('phone', $redactedDriverA) && $redactedDriverA['name'] === $driverA['name']
    && $redactedDriverA['license_expires_on'] === $driverA['license_expires_on'],
    'operations.view reads drivers without phone');
$redactedHistoryA = $fleet->history(FleetKind::Driver, $driverA['id'], 1)['data'];
check(($redactedHistoryA[0]['restricted_changes'] ?? []) === ['phone']
    && ! array_key_exists('phone', $redactedHistoryA[0]['before'])
    && ! array_key_exists('phone', $redactedHistoryA[0]['after']),
    'operations.view driver history omits phone and marks restricted phone change');
$capabilitiesRef->capabilities = ['operations.transition', 'reservations.view', 'reservations.manage'];
fails(fn () => $fleet->list(FleetKind::Driver, [], 1), AccessDenied::class);
fails(fn () => $fleet->history(FleetKind::Vehicle, $vehicleA['id'], 1), AccessDenied::class);
$capabilitiesRef->capabilities = null;

// 15b. Every block, and the exception that only a reason allows.
$first = $bookMission('2032-01-20T10:00:00-04:00');
$conflicts(fn () => $assignFleet($first, $inactiveDriver['id'], $vehicleA['id']), 'resource_inactive', 'Inactive driver blocks');
fails(fn () => $assignFleet($first, (string) Str::uuid(), $vehicleA['id']), InvalidArgumentException::class);
fails(fn () => $assignFleet($first, $driverA['id'], $driverA['id']), InvalidArgumentException::class);
$foreignDriver = (string) Str::uuid();
DB::table('apollo_operations_drivers')->insert(['operator_id' => 'operator-other', 'id' => $foreignDriver, 'name' => 'Ajeno', 'languages' => '[]',
    'active'                                                  => true, 'unavailability' => '[]', 'revision' => 1]);
fails(fn () => $assignFleet($first, $foreignDriver, $vehicleA['id']), InvalidArgumentException::class);
check(! in_array($foreignDriver, array_column($operations->resources($first['mission_id'])['drivers'], 'id'), true), 'Options never include another operator');
$expiredDriver = $saveDriver(['name' => 'Licencia vencida', 'licenseExpiresOn' => '2032-01-19']);
$lastDayDriver = $saveDriver(['name' => 'Último día', 'licenseExpiresOn' => '2032-01-20']);
$undatedDriver = $saveDriver(['name' => 'Sin fecha', 'licenseExpiresOn' => null]);
$restingDriver = $saveDriver(['name' => 'De descanso', 'unavailability' => [
    ['starts_at' => '2032-01-20T10:00:00-04:00', 'ends_at' => '2032-01-20T18:00:00-04:00', 'reason' => 'Descanso'],
]]);
$workshopVehicle = $saveVehicle(['name' => 'En taller', 'unavailability' => [
    ['starts_at' => '2032-01-19T10:00:00-04:00', 'ends_at' => '2032-01-20T10:00:01-04:00', 'reason' => 'Mantenimiento'],
]]);
// Edit only restingDriver's unavailability reason and verify read-only vs dispatch projection + vehicle preservation.
$restingDriverUpdated = $saveDriver([
    'name'           => $restingDriver['name'],
    'phone'          => '809-555-9876',
    'unavailability' => [
        ['starts_at' => '2032-01-20T10:00:00-04:00', 'ends_at' => '2032-01-20T18:00:00-04:00', 'reason' => 'Reposo privado'],
    ],
], $restingDriver['id'], 1);
$capabilitiesRef->capabilities = ['operations.view'];
$restingListJson = json_encode($fleet->list(FleetKind::Driver, ['q' => 'descanso'], 1)['data'], JSON_THROW_ON_ERROR);
$restingDetailViewOnly = $fleet->find(FleetKind::Driver, $restingDriver['id']);
$restingHistoryViewOnly = $fleet->history(FleetKind::Driver, $restingDriver['id'], 1)['data'];
check(! array_key_exists('phone', $restingDetailViewOnly)
    && ! array_key_exists('reason', $restingDetailViewOnly['unavailability'][0])
    && $restingDetailViewOnly['unavailability'][0]['starts_at'] === '2032-01-20T10:00:00-04:00'
    && $restingDetailViewOnly['unavailability'][0]['ends_at'] === '2032-01-20T18:00:00-04:00'
    && ($restingHistoryViewOnly[0]['restricted_changes'] ?? []) === ['phone', 'unavailability_reason']
    && ! str_contains($restingListJson.json_encode([$restingDetailViewOnly, $restingHistoryViewOnly], JSON_THROW_ON_ERROR), '809-555-9876')
    && ! str_contains($restingListJson.json_encode([$restingDetailViewOnly, $restingHistoryViewOnly], JSON_THROW_ON_ERROR), 'Reposo privado')
    && ! str_contains($restingListJson.json_encode([$restingDetailViewOnly, $restingHistoryViewOnly], JSON_THROW_ON_ERROR), 'Descanso'),
    'Read-only driver list, detail and history omit phone and unavailability reasons while keeping dates');
$workshopVehicleViewOnly = $fleet->find(FleetKind::Vehicle, $workshopVehicle['id']);
check($workshopVehicleViewOnly['unavailability'][0]['reason'] === 'Mantenimiento', 'Vehicle unavailability reason stays visible to operations.view');
$capabilitiesRef->capabilities = ['operations.dispatch', 'operations.view'];
$restingDetailDispatch = $fleet->find(FleetKind::Driver, $restingDriver['id']);
check($restingDetailDispatch['phone'] === '809-555-9876'
    && $restingDetailDispatch['unavailability'][0]['reason'] === 'Reposo privado',
    'Dispatch receives phone and reason immediately without cache interference');
$capabilitiesRef->capabilities = null;
$smallVehicle = $saveVehicle(['name' => 'Sedán', 'passengerCapacity' => 1]);
$conflicts(fn () => $assignFleet($first, $expiredDriver['id'], $vehicleA['id'], 'Con motivo'), 'license_expired', 'A reason never lifts an expired license');
$conflicts(fn () => $assignFleet($first, $restingDriver['id'], $vehicleA['id'], 'Con motivo'), 'resource_unavailable', 'Driver unavailability blocks');
$conflicts(fn () => $assignFleet($first, $driverA['id'], $workshopVehicle['id'], 'Con motivo'), 'resource_unavailable', 'Vehicle maintenance blocks');
$conflicts(fn () => $assignFleet($first, $driverA['id'], $smallVehicle['id'], 'Con motivo'), 'capacity_exceeded', 'Capacity blocks');
check($optionOf($first, 'drivers', $lastDayDriver['id'])['eligibility'] === 'eligible'
    && $optionOf($first, 'drivers', $undatedDriver['id'])['warnings'] === ['license_missing']
    && $optionOf($first, 'drivers', $expiredDriver['id'])['reasons'] === ['license_expired']
    && $optionOf($first, 'vehicles', $smallVehicle['id'])['reasons'] === ['capacity_exceeded']
    && ! array_key_exists('phone', $optionOf($first, 'drivers', $driverA['id'])),
    'Options mark ineligible resources with their reasons and omit the phone');

$assignOperation = (string) Str::uuid();
$assignedFirst = $assignFleet($first, $driverA['id'], $vehicleA['id'], operation: $assignOperation);
$fleetAssignment = ['kind' => 'own', 'driver_id' => $driverA['id'], 'vehicle_id' => $vehicleA['id'], 'driver_name' => 'Ana Chofer', 'vehicle_label' => 'Ficha 07'];
check($assignedFirst['assignment'] === $fleetAssignment && $assignedFirst['attention'] === [], 'Assignment by id freezes both names');
check($assignFleet($first, $driverA['id'], $vehicleA['id'], operation: $assignOperation) == $assignedFirst, 'Assignment retry is idempotent');
$conflicts(fn () => $assignFleet($first, $lastDayDriver['id'], $vehicleA['id'], operation: $assignOperation), 'conflict', 'Altered assignment retry conflicts');
$conflicts(fn () => $assignFleet($first, $driverA['id'], $vehicleA['id']), 'conflict', 'Stale mission revision conflicts');
check($optionOf($first, 'drivers', $driverA['id'])['eligibility'] === 'eligible', 'A mission does not overlap itself');

$near = $bookMission('2032-01-20T10:59:00-04:00');
$conflicts(fn () => $assignFleet($near, $driverA['id'], $smallVehicle['id']), 'capacity_exceeded', 'A block prevails over an overlap');
$vehicleB = $saveVehicle(['name' => 'Ficha 08', 'plate' => null]);
$conflicts(fn () => $assignFleet($near, $driverA['id'], $vehicleB['id']), 'resource_overlap', 'Same driver 59 minutes away needs a reason');
$conflicts(fn () => $assignFleet($near, $lastDayDriver['id'], $vehicleA['id']), 'resource_overlap', 'Same vehicle 59 minutes away needs a reason');
$bigVehicle = $saveVehicle(['name' => 'Ficha 09', 'plate' => null]);
$exact = $bookMission('2032-01-20T11:00:00-04:00');
check($optionOf($exact, 'drivers', $driverA['id'])['eligibility'] === 'eligible', 'Exactly 60 minutes away needs no reason');
$conflicts(fn () => $assignFleet($near, $driverA['id'], $vehicleB['id'], 'Cambio de chofer'), 'resource_overlap', 'A reason alone never accepts an overlap');
$conflicts(fn () => $assignFleet($near, $driverA['id'], $vehicleB['id'], accept: true), 'resource_overlap', 'Accepting an overlap still needs a reason');
$conflicts(fn () => $assignFleet($near, $driverA['id'], $smallVehicle['id'], 'Con motivo', accept: true), 'capacity_exceeded', 'Accepting an overlap lifts no other block');
$conflicts(fn () => $assignFleet($near, $inactiveDriver['id'], $vehicleB['id'], 'Con motivo', accept: true), 'resource_inactive', 'Accepting an overlap never enables an inactive driver');
$conflicts(fn () => $assignFleet($near, $expiredDriver['id'], $vehicleB['id'], 'Con motivo', accept: true), 'license_expired', 'Accepting an overlap never lifts an expired license');
$conflicts(fn () => $assignFleet($near, $restingDriver['id'], $vehicleB['id'], 'Con motivo', accept: true), 'resource_unavailable', 'Accepting an overlap never lifts unavailability');
check($operations->findService($near['id'])['revision'] === 1 && count($operations->events($near['id'], 1)['data']) === 1, 'Rejected overlaps write nothing');
foreach ([AssignmentInput::own('Ana', 'Van'), AssignmentInput::supplier($transportSupplierId, null, null), AssignmentInput::clear()] as $withoutIds) {
    fails(fn () => $operations->assign($near['mission_id'], (string) Str::uuid(), 1, $withoutIds, 'Con motivo', true), InvalidArgumentException::class);
}
$overlapOperation = (string) Str::uuid();
$nearAssigned = $assignFleet($near, $driverA['id'], $vehicleB['id'], 'Mismo hotel de origen', $overlapOperation, true);
$overlapEvent = $operations->events($near['id'], 1)['data'][0];
check($nearAssigned['attention'] === [] && ! array_key_exists('overlap_accepted', $nearAssigned)
    && $overlapEvent['reason'] === 'Mismo hotel de origen' && $overlapEvent['after']['overlap_accepted'] === true
    && ! array_key_exists('overlap_accepted', $overlapEvent['before'])
    && ! str_contains(json_encode($overlapEvent, JSON_THROW_ON_ERROR), $first['mission_id']),
    'The accepted overlap stays in its event without data of the other service');
check($assignFleet($near, $driverA['id'], $vehicleB['id'], 'Mismo hotel de origen', $overlapOperation, true) == $nearAssigned, 'Accepted overlap retry is idempotent');
$conflicts(fn () => $assignFleet($near, $driverA['id'], $vehicleB['id'], 'Mismo hotel de origen', $overlapOperation), 'conflict', 'The acceptance is part of the operation');
check(DB::table('apollo_operations_mission_events')->where('operator_id', OPS_OPERATOR)->where('operation_id', $assignOperation)->value('fingerprint')
    === hash('sha256', json_encode(['action' => 'assign', 'mission_id' => $first['mission_id'], 'expected_revision' => 1,
        'assignment'                         => ['kind' => 'own', 'driver_id' => $driverA['id'], 'vehicle_id' => $vehicleA['id']], 'reason' => null], JSON_THROW_ON_ERROR)),
    'Requests without acceptance keep their previous fingerprint');
$exactAssigned = $assignFleet($exact, $lastDayDriver['id'], $bigVehicle['id'], accept: true);
check(! array_key_exists('overlap_accepted', $operations->events($exact['id'], 1)['data'][0]['after']), 'An unnecessary acceptance is ignored and not recorded');
$conflicts(fn () => $assignFleet($exactAssigned, $driverA['id'], $bigVehicle['id'], 'Cambio de chofer'), 'resource_overlap',
    'Reassigning for another reason never accepts a new overlap');

// Overlaps cross the Santo Domingo midnight and ignore withdrawn missions.
$beforeMidnight = $bookMission('2032-01-21T23:40:00-04:00');
$afterMidnight = $bookMission('2032-01-22T00:10:00-04:00');
$assignFleet($beforeMidnight, $driverA['id'], $vehicleA['id']);
$conflicts(fn () => $assignFleet($afterMidnight, $driverA['id'], $vehicleB['id']), 'resource_overlap', 'Overlap crosses midnight');
$setStatus($beforeMidnight['reservation'], 1, ReservationStatus::Cancelled);
$withdrawnFleet = $operations->findService($beforeMidnight['id']);
check($withdrawnFleet['closed'] === true && $withdrawnFleet['assignment'] === $fleetAssignment && $withdrawnFleet['attention'] === [],
    'Withdrawn mission keeps its assignment without attention');
$assignFleet($afterMidnight, $driverA['id'], $vehicleB['id']);
$conflicts(fn () => $operations->resources($beforeMidnight['mission_id']), 'invalid_transition', 'A withdrawn mission has no assignment options');

// 15c. Later changes never unassign: they raise attention until the mission passes a review.
$moved = $bookMission('2032-01-30T10:00:00-04:00');
$van = $saveVehicle(['name' => 'Ficha 04', 'passengerCapacity' => 4]);
$movedAssignment = $assignFleet($moved, $driverA['id'], $van['id'])['assignment'];
$reservations->apply(opsReservationCommand($moved['reservation'], (string) Str::uuid(), 1, '2032-01-30T10:00:00-04:00', 5));
$overCapacity = $operations->findService($moved['id']);
check($overCapacity['assignment'] === $movedAssignment && $overCapacity['attention'] === ['route_changed', 'resource_conflict'],
    'More passengers than seats raises resource_conflict without unassigning');
check(array_column($operations->listServices('2032-01-30', [], 1)['data'], 'attention') === [['route_changed', 'resource_conflict']], 'The list derives the same attention');
$conflicts(fn () => $operations->reviewRoute($moved['mission_id'], (string) Str::uuid(), $overCapacity['revision'], 'Reviso', true), 'capacity_exceeded',
    'A review cannot keep a vehicle without enough seats');
$bus = $saveVehicle(['name' => 'Autobús', 'passengerCapacity' => 30]);
$reassigned = $assignFleet($overCapacity, $driverA['id'], $bus['id']);
check(! in_array('resource_conflict', $reassigned['attention'], true), 'Reassigning clears resource_conflict');

$other = $bookMission('2032-01-24T10:00:00-04:00');
$assignFleet($other, $driverA['id'], $vehicleB['id']);
$shifting = $bookMission('2032-01-24T14:00:00-04:00');
$assignFleet($shifting, $driverA['id'], $vehicleA['id']);
$reservations->apply(opsReservationCommand($shifting['reservation'], (string) Str::uuid(), 1, '2032-01-24T10:30:00-04:00'));
$shifted = $operations->findService($shifting['id']);
check($shifted['attention'] === ['route_changed', 'resource_conflict'], 'A schedule change into an overlap raises resource_conflict');
$conflicts(fn () => $operations->reviewRoute($shifting['mission_id'], (string) Str::uuid(), $shifted['revision'], null), 'resource_overlap', 'Reviewing an overlap needs its acceptance');
$conflicts(fn () => $operations->reviewRoute($shifting['mission_id'], (string) Str::uuid(), $shifted['revision'], 'Hora confirmada'), 'resource_overlap', 'A review reason alone never accepts an overlap');
$conflicts(fn () => $operations->reviewRoute($shifting['mission_id'], (string) Str::uuid(), $shifted['revision'], null, true), 'resource_overlap', 'Accepting an overlap in a review needs a reason');
check($operations->findService($shifting['id'])['revision'] === $shifted['revision'], 'Rejected reviews write nothing');
$reviewOperation = (string) Str::uuid();
$reviewShifted = static fn (bool $accept): array => $operations->reviewRoute($shifting['mission_id'], $reviewOperation, $shifted['revision'], 'Traslado compartido', $accept);
$reviewedOverlap = $reviewShifted(true);
check($reviewedOverlap['attention'] === [] && $operations->events($shifting['id'], 1)['data'][0]['after']['overlap_accepted'] === true, 'An accepted review clears resource_conflict and is recorded');
check($reviewShifted(true) == $reviewedOverlap, 'Accepted review retry is idempotent');
$conflicts(fn () => $reviewShifted(false), 'conflict', 'The acceptance is part of the review operation');
$reservations->apply(opsReservationCommand($shifting['reservation'], (string) Str::uuid(), 2, '2032-01-24T16:00:00-04:00'));
$operations->reviewRoute($shifting['mission_id'], (string) Str::uuid(), $reviewedOverlap['revision'] + 1, null, true);
check(! array_key_exists('overlap_accepted', $operations->events($shifting['id'], 1)['data'][0]['after']), 'A review without overlap ignores the acceptance');

// 15d. Deactivating keeps past assignments; renaming does not rewrite frozen names.
$driverA = $saveDriver(['name' => 'Ana Renombrada', 'phone' => null, 'active' => false], $driverA['id'], $driverA['revision']);
$afterDeactivation = $operations->findService($first['id']);
check($afterDeactivation['assignment'] === $fleetAssignment && $afterDeactivation['attention'] === ['resource_conflict'] && $afterDeactivation['revision'] === $assignedFirst['revision'],
    'Deactivation keeps the assignment and flags the pending mission');
$started = $operations->transition($first['mission_id'], (string) Str::uuid(), $assignedFirst['revision'], 'in_progress', null);
check($started['assignment'] === $fleetAssignment && $started['attention'] === [], 'Execution keeps the frozen assignment');
$driverA = $saveDriver(['phone' => null], $driverA['id'], $driverA['revision']);

// 15e. New typed own assignments are rejected; the ones stored before stay readable and operable.
$legacyText = $bookMission('2032-01-31T10:00:00-04:00');
foreach ([null, 'Con motivo'] as $reason) {
    fails(fn () => $operations->assign($legacyText['mission_id'], (string) Str::uuid(), 1, AssignmentInput::own('Ana Chofer', 'Ficha 07'), $reason), InvalidArgumentException::class);
}
check($operations->findService($legacyText['id'])['revision'] === 1 && count($operations->events($legacyText['id'], 1)['data']) === 1, 'A rejected typed assignment writes nothing');

$stored = opsSeedFreeText($legacyText['mission_id'], 1, $actorUserId, 'Ana Chofer', 'Ficha 07');
$typed = ['kind' => 'own', 'driver_name' => 'Ana Chofer', 'vehicle_label' => 'Ficha 07'];
$legacyView = $operations->findService($legacyText['id']);
check($legacyView['assignment'] === $typed && $legacyView['attention'] === []
    && $operations->events($legacyText['id'], 1)['data'][0]['after']['assignment']['driver_name'] === 'Ana Chofer', 'A stored typed assignment shows on the detail and its history');
check(in_array($legacyText['id'], array_column($operations->listServices('2032-01-31', [], 1)['data'], 'id'), true), 'A stored typed assignment stays on the board');
check($operations->assign($legacyText['mission_id'], $stored['operation'], 1, $stored['assignment'], null)['revision'] === 2, 'Repeating the stored operation returns its result');
$conflicts(fn () => $operations->assign($legacyText['mission_id'], $stored['operation'], 1, AssignmentInput::own('Otra', 'Ficha 07'), null), 'conflict', 'The stored operation id keeps its body');
fails(fn () => $operations->assign($legacyText['mission_id'], (string) Str::uuid(), 2, $stored['assignment'], null), InvalidArgumentException::class);

// Started, completed, corrected both ways and removed, without the typed names ever being lost.
foreach ([2 => ['in_progress', null], 3 => ['completed', null], 4 => ['in_progress', 'Corrección'], 5 => ['pending', 'Corrección']] as $revision => [$target, $reason]) {
    $moved = $operations->transition($legacyText['mission_id'], (string) Str::uuid(), $revision, $target, $reason);
    check($moved['execution_status'] === $target && $moved['assignment'] === $typed, 'A stored typed assignment moves to '.$target);
}
$removedTyped = $operations->assign($legacyText['mission_id'], (string) Str::uuid(), 6, AssignmentInput::clear(), null);
check($removedTyped['assignment'] === null && $operations->events($legacyText['id'], 1)['data'][0]['before']['assignment']['driver_name'] === 'Ana Chofer',
    'Removing a stored typed assignment keeps it in history');

// A changed route cannot be confirmed with a typed assignment: no fleet rule can be checked on it.
opsSeedFreeText($legacyText['mission_id'], 7, $actorUserId, 'Ana Chofer', 'Ficha 07');
$reservations->apply(opsReservationCommand($legacyText['reservation'], (string) Str::uuid(), 1, '2032-01-31T10:00:00-04:00', 3));
$changedTyped = $operations->findService($legacyText['id']);
check($changedTyped['route_changed'] === true && $changedTyped['assignment'] === $typed, 'The reservation change keeps the typed assignment');
fails(fn () => $operations->reviewRoute($legacyText['mission_id'], (string) Str::uuid(), $changedTyped['revision'], 'Confirmo'), InvalidArgumentException::class);
check($operations->findService($legacyText['id']) == $changedTyped, 'A rejected route review writes nothing');
$noShowById = $assignFleet($changedTyped, $driverA['id'], $vehicleA['id']);
check($noShowById['assignment'] === $fleetAssignment && $noShowById['route_changed'] === false, 'Replacing it with registered fleet clears the review');
$switched = $operations->assign($legacyText['mission_id'], (string) Str::uuid(), $noShowById['revision'], AssignmentInput::supplier($transportSupplierId, null, null), 'Servicio urgente');
check($switched['assignment']['kind'] === 'supplier' && DB::table('apollo_operations_missions')->where('id', $legacyText['mission_id'])->value('driver_id') === null,
    'Switching to a supplier releases the own fleet');
$noShowById = $assignFleet($switched, $driverA['id'], $vehicleA['id']);
$clockRef->now = new DateTimeImmutable('2032-01-31T12:00:00-04:00');
$noShowFleet = $operations->recordNoShow($legacyText['mission_id'], (string) Str::uuid(), $noShowById['revision'], NoShowInput::create(
    '2032-01-31T10:00:00-04:00', '2032-01-31T10:20:00-04:00', [['channel' => 'phone', 'attempted_at' => '2032-01-31T10:05:00-04:00', 'result' => 'no_answer']], 'No llegó',
));
check($noShowFleet['execution_status'] === 'no_show' && $noShowFleet['assignment'] === $fleetAssignment && $noShowFleet['attention'] === [], 'No-show keeps the assignment by id');
$fleetExcursionId = (string) Str::uuid();
$reservations->apply($excResCmd($fleetExcursionId, 0, '2032-01-31', supplier: $excSupplierA));
$fleetExcursion = $operations->listServices('2032-01-31', ['type' => 'excursion'], 1)['data'][0];
fails(fn () => $assignFleet($fleetExcursion, $driverA['id'], $vehicleA['id'], 'Con motivo'), InvalidArgumentException::class);
fails(fn () => $operations->resources($fleetExcursion['mission_id']), InvalidArgumentException::class);

// 15f. Real races: whoever holds the driver or the vehicle first decides what the other one sees.
$fleetContender = static function (array $service, string $driver, string $vehicle, callable $winner): array {
    $connection = 'apollo-ops-fleet-'.Str::uuid();
    $process = new Process([PHP_BINARY, __FILE__, 'assign-contender'], input: json_encode([
        'mission_id' => $service['mission_id'], 'operation_id' => (string) Str::uuid(), 'expected_revision' => $service['revision'],
        'connection' => $connection, 'driver_id' => $driver, 'vehicle_id' => $vehicle,
    ], JSON_THROW_ON_ERROR), timeout: 55);

    return json_decode(postgresContender($process, $connection, $winner, 'transactionid'), true, flags: JSON_THROW_ON_ERROR);
};
$raceOne = $bookMission('2032-01-26T10:00:00-04:00');
$raceTwo = $bookMission('2032-01-26T10:30:00-04:00');
check($fleetContender($raceTwo, $driverA['id'], $vehicleB['id'], fn () => $assignFleet($raceOne, $driverA['id'], $vehicleA['id'])) === ['error' => 'resource_overlap']
    && $operations->findService($raceTwo['id'])['assignment'] === null, 'Two simultaneous assignments of a driver cannot bypass the overlap');
check($fleetContender($raceTwo, $undatedDriver['id'], $bus['id'], fn () => $operations->assign($raceOne['mission_id'], (string) Str::uuid(), 2,
    AssignmentInput::ownFleet($driverA['id'], $bus['id']), null)) === ['error' => 'resource_overlap'], 'Two simultaneous assignments of a vehicle cannot bypass the overlap');
check($fleetContender($raceTwo, $undatedDriver['id'], $vehicleB['id'], fn () => $saveDriver(['name' => 'Sin fecha', 'licenseExpiresOn' => null, 'active' => false],
    $undatedDriver['id'], 1)) === ['error' => 'resource_inactive'], 'A simultaneous deactivation is seen by the assignment');

// 15g. SQL invariants and protected rollback.
foreach ([['driver_id' => null], ['assignment_kind' => 'supplier', 'supplier_id' => $transportSupplierId], ['driver_id' => $foreignDriver]] as $invalid) {
    fails(fn () => DB::transaction(fn () => DB::table('apollo_operations_missions')->where('id', $raceOne['mission_id'])->update($invalid)), QueryException::class);
}
try {
    $fleetMigration->down();
    check(false, 'Fleet rollback must refuse once there is data');
} catch (QueryException $error) {
    check(str_contains($error->getMessage(), 'Cannot roll back operations fleet'), 'Fleet rollback explains its refusal');
}

// 16. Go-show and urgent services: recorded and executed without a reservation, regularized by linking one of its routes.
$clockRef->now = new DateTimeImmutable('2032-01-27T12:00:00-04:00');
$capabilitiesRef->capabilities = null;
$declare = static fn (array $overrides = [], ?string $operation = null): array => $unplanned->register($operation ?? (string) Str::uuid(), new UnplannedServiceInput(...[
    'origin'              => UnplannedOrigin::GoShow, 'leadName' => 'Pasajera Sin Reserva', 'adults' => 2, 'children' => 0, 'infants' => 0,
    'originId'            => OPS_AIRPORT, 'destinationId' => OPS_LODGING, 'scheduledAt' => '2032-01-27T13:30:00-04:00', 'mode' => 'private', 'flight' => null,
    'phone'               => null, 'language' => null, 'claimedAgencyName' => 'Agencia Que Dice', 'internalNote' => null, 'authorizedBy' => 'Jefa de turno',
    'authorizationReason' => 'Vuelo ya en tierra', 'evidenceKinds' => [], 'evidenceNote' => null, ...$overrides,
]));
$regularize = static fn (array $service, string $target, ?string $route = null, ?string $resolution = null, ?string $operation = null, ?int $revision = null): array => $unplanned->regularize(
    $service['id'], $operation ?? (string) Str::uuid(), $revision ?? $service['unplanned']['regularization']['revision'], $target, 'Seguimiento sintético', $resolution, $route);
$listed = static fn (string $date, array $filters = []): array => array_column($operations->listServices($date, $filters, 1)['data'], null, 'id');
$operational = static fn (array $service): array => $statuses->byRouteIds(OPS_OPERATOR, [$service['route_id']])[$service['route_id']];
$openPending = ['mission' => 'open', 'planning_status' => 'unassigned', 'execution_status' => 'pending'];

// 16a. Registration: what is known, what is only claimed, who authorized it and nothing invented.
$goShowOperation = (string) Str::uuid();
$goShow = $declare(operation: $goShowOperation);
check($goShow['id'] === $goShowOperation && $goShow['origin'] === 'go_show' && $goShow['type'] === 'transfer' && $goShow['kind'] === 'arrival'
    && [$goShow['reservation_id'], $goShow['route_id'], $goShow['code'], $goShow['holder_name'], $goShow['public_notes']] === [null, null, null, null, null]
    && $goShow['lead_name'] === 'Pasajera Sin Reserva' && $goShow['scheduled_at'] === '2032-01-27T13:30:00-04:00'
    && array_column($goShow['stops'], 'place_name') === ['Ops Airport One', 'Ops Hotel']
    && $goShow['attention'] === ['unassigned', 'unregularized', 'next_120'], 'A go-show is recorded without reservation, route, code or holder');
check($goShow['unplanned']['claimed_agency'] === ['name' => 'Agencia Que Dice', 'verified' => false]
    && $goShow['unplanned']['evidence'] === ['available' => false, 'kinds' => [], 'note' => null]
    && $goShow['unplanned']['authorization'] === ['authorized_by' => 'Jefa de turno', 'reason' => 'Vuelo ya en tierra']
    && $goShow['unplanned']['regularization'] === ['status' => 'pending', 'resolution' => null, 'revision' => 1]
    && $goShow['unplanned']['declared_applies'] === false && $goShow['unplanned']['differences'] === [], 'Missing evidence and the claimed agency are explicit');
check($declare(operation: $goShowOperation) == $goShow
    && DB::table('apollo_operations_services')->where('operator_id', OPS_OPERATOR)->where('origin', 'go_show')->count() === 1, 'Registration retry creates nothing');
$conflicts(fn () => $declare(['adults' => 3], $goShowOperation), 'conflict', 'Altered registration retry conflicts');
$conflicts(fn () => $declare(operation: $assignOperation), 'conflict', 'An operation id already used by a mission cannot record a service');
$inactivePlace = (string) Str::uuid();
DB::table('apollo_catalog_places')->insert(['operator_id' => OPS_OPERATOR, 'id' => $inactivePlace, 'name' => 'Ops Closed', 'type' => 'lodging', 'aliases' => '[]', 'active' => false, 'revision' => 1]);
foreach ([
    ['originId' => $inactivePlace], ['originId' => (string) Str::uuid()], ['scheduledAt' => '2032-01-28T12:00:01-04:00'], ['scheduledAt' => '2032-01-20T11:59:59-04:00'],
    ['origin' => UnplannedOrigin::AgencyUrgent, 'scheduledAt' => '2032-02-03T12:00:01-04:00'],
] as $invalid) {
    fails(fn () => $declare($invalid), InvalidArgumentException::class);
}
$urgent = $declare(['origin' => UnplannedOrigin::AgencyUrgent, 'scheduledAt' => '2032-01-27T14:15:00-04:00', 'evidenceKinds' => ['voucher', 'email'], 'evidenceNote' => 'Voucher a nombre distinto']);
check($urgent['origin'] === 'agency_urgent' && $urgent['unplanned']['evidence'] === ['available' => true, 'kinds' => ['email', 'voucher'], 'note' => 'Voucher a nombre distinto'],
    'Urgent service keeps the evidence it has');
foreach ([['operations.view'], ['operations.transition'], ['reservations.manage', 'reservations.view']] as $caps) {
    $capabilitiesRef->capabilities = $caps;
    fails(fn () => $declare(), AccessDenied::class);
    fails(fn () => $regularize($goShow, 'investigating'), AccessDenied::class);
}
fails(fn () => $unplanned->list(null, 1), AccessDenied::class);
fails(fn () => $unplanned->events($goShow['id'], 1), AccessDenied::class);
$capabilitiesRef->capabilities = null;

// 16b. Same board, same fleet rules, same transitions and no-show as a reserved service.
$booked = $bookMission('2032-01-27T13:45:00-04:00');
check(array_keys($listed('2032-01-27')) === [$goShow['id'], $booked['id'], $urgent['id']], 'The daily list mixes both origins in schedule order');
check(array_keys($listed('2032-01-27', ['mode' => 'shared'])) === [] && $listed('2032-01-27', ['type' => 'excursion']) === []
    && $listed('2032-01-26', ['planning_status' => 'unassigned', 'execution_status' => 'completed']) === [], 'Daily filters reach unplanned services');
$bookedAssigned = $assignFleet($booked, $driverA['id'], $vehicleB['id']);
$conflicts(fn () => $assignFleet($goShow, $driverA['id'], $vehicleA['id']), 'resource_overlap', 'An unplanned service sees the overlap of a reserved one');
$goShow = $assignFleet($goShow, $saveDriver(['name' => 'Turno Go-show'])['id'], $vehicleA['id']);
$goShowDriver = $goShow['assignment']['driver_id'];
$conflicts(fn () => $assignFleet($bookedAssigned, $goShowDriver, $vehicleB['id']), 'resource_overlap', 'A reserved service sees the overlap of an unplanned one');
$clockRef->now = new DateTimeImmutable('2032-01-27T14:00:00-04:00');
$goShow = $operations->transition($goShow['mission_id'], (string) Str::uuid(), $goShow['revision'], 'in_progress', null);
$goShow = $operations->transition($goShow['mission_id'], (string) Str::uuid(), $goShow['revision'], 'completed', null);
check($goShow['execution_status'] === 'completed' && $goShow['attention'] === ['unregularized'] && $goShow['unplanned']['declared_applies'] === true,
    'A completed go-show still asks for its regularization');
$absent = $declare(['scheduledAt' => '2032-01-27T13:00:00-04:00', 'leadName' => 'Ausente']);
$absent = $operations->assign($absent['mission_id'], (string) Str::uuid(), 1, AssignmentInput::supplier($transportSupplierId, null, null), 'Servicio urgente');
$absent = $operations->recordNoShow($absent['mission_id'], (string) Str::uuid(), $absent['revision'], NoShowInput::create(
    '2032-01-27T13:00:00-04:00', '2032-01-27T13:20:00-04:00', [['channel' => 'phone', 'attempted_at' => '2032-01-27T13:10:00-04:00', 'result' => 'no_answer']], 'No apareció'));
check($absent['execution_status'] === 'no_show' && $absent['attention'] === ['unregularized'], 'No-show works without a reservation');
check(array_column($operations->events($goShow['id'], 1)['data'], 'event_type') === ['execution_transition', 'execution_transition', 'assigned', 'mission_created'], 'Mission history is the usual one');

// 16c. Regularization is separate from execution, with its own revision and immutable history.
$investigateOperation = (string) Str::uuid();
$investigated = $regularize($urgent, 'investigating', operation: $investigateOperation);
check($investigated['unplanned']['regularization'] === ['status' => 'investigating', 'resolution' => null, 'revision' => 2] && $investigated['revision'] === $urgent['revision'],
    'Investigating does not touch the mission');
check($regularize($urgent, 'investigating', operation: $investigateOperation) == $investigated, 'Regularization retry is idempotent');
$conflicts(fn () => $regularize($urgent, 'rejected', resolution: 'Otra', operation: $investigateOperation), 'conflict', 'Altered regularization retry conflicts');
$conflicts(fn () => $regularize($urgent, 'rejected', resolution: 'Tarde'), 'conflict', 'Stale regularization revision conflicts');
$conflicts(fn () => $regularize($investigated, 'investigating'), 'invalid_transition', 'Investigating twice is not a transition');
fails(fn () => $regularize($investigated, 'rejected'), InvalidArgumentException::class);
fails(fn () => $regularize($investigated, 'regularized'), InvalidArgumentException::class);
fails(fn () => $regularize($investigated, 'pending'), InvalidArgumentException::class);
fails(fn () => $regularize([...$booked, 'unplanned' => $goShow['unplanned']], 'investigating'), OperationNotFound::class);
$assignedUrgent = $operations->assign($urgent['mission_id'], (string) Str::uuid(), 1, opsSpareFleet(), null);
$rejected = $regularize($assignedUrgent, 'rejected', resolution: 'La agencia no reconoce el pedido');
check($rejected['closed'] === true && $rejected['closed_cause'] === 'unplanned_rejected' && $rejected['attention'] === []
    && $rejected['unplanned']['regularization']['resolution'] === 'La agencia no reconoce el pedido'
    && ! isset($listed('2032-01-27')[$urgent['id']]) && isset($listed('2032-01-27', ['closed' => true])[$urgent['id']]), 'Rejecting withdraws a service that never started');
$reopened = $regularize($rejected, 'investigating');
check($reopened['closed'] === false && $reopened['planning_status'] === 'unassigned' && $reopened['assignment'] === null && $reopened['unplanned']['regularization']['resolution'] === null
    && isset($listed('2032-01-27')[$urgent['id']]), 'Reopening returns it pending and unassigned');
$rejectedDone = $regularize($goShow, 'rejected', resolution: 'Se asume como cortesía');
check($rejectedDone['closed'] === false && $rejectedDone['execution_status'] === 'completed' && $rejectedDone['revision'] === $goShow['revision'] && $rejectedDone['attention'] === [],
    'Rejecting a performed service keeps what happened');
$goShow = $regularize($rejectedDone, 'investigating');
$urgentHistory = $unplanned->events($urgent['id'], 1)['data'];
check(array_column(array_column($urgentHistory, 'after'), 'status') === ['investigating', 'rejected', 'investigating', 'pending'] && end($urgentHistory)['before'] === null
    && $urgentHistory[1]['after']['resolution'] === 'La agencia no reconoce el pedido' && $urgentHistory[0]['actor_name'] === 'Ops Integration Actor'
    && array_values(array_unique(array_column([...$urgentHistory, ...$operations->events($urgent['id'], 1)['data']], 'occurred_at'))) === ['2032-01-27T18:00:00+00:00', '2032-01-27T16:00:00+00:00']
    && ! array_key_exists('fingerprint', $urgentHistory[0]), 'Every step keeps its reason, resolution and author');

// 16d. Linking a performed service: the reservation is not touched and one trip has one mission.
$sameRoute = $bookMission('2032-01-27T15:00:00-04:00', 3);
$reservationBefore = $reservations->find($sameRoute['reservation']);
$conflicts(fn () => $regularize($goShow, 'regularized', $bookMission('2032-01-28T00:00:00-04:00')['route_id']), 'route_date_mismatch', 'The route must be of the same business date');
$conflicts(fn () => $regularize($goShow, 'regularized', $bookedAssigned['route_id']), 'route_not_linkable', 'An assigned automatic mission is never discarded');
fails(fn () => $regularize($goShow, 'regularized', (string) Str::uuid()), InvalidArgumentException::class);
$linkOperation = (string) Str::uuid();
$linked = $regularize($goShow, 'regularized', $sameRoute['route_id'], operation: $linkOperation);
check($linked['reservation_id'] === $sameRoute['reservation'] && $linked['route_id'] === $sameRoute['route_id'] && $linked['code'] === $reservationBefore['code']
    && $linked['holder_name'] === 'Titular Ops' && $linked['adults'] === 3 && $linked['origin'] === 'go_show' && $linked['attention'] === []
    && $linked['unplanned']['declared']['adults'] === 2 && $linked['unplanned']['declared']['scheduled_at'] === '2032-01-27T13:30:00-04:00'
    && $linked['unplanned']['declared_applies'] === true && $linked['unplanned']['differences'] === ['scheduled_at', 'passengers'], 'Linked service shows the reservation and what was declared');
check($regularize($goShow, 'regularized', $sameRoute['route_id'], operation: $linkOperation) == $linked, 'Link retry is idempotent');
check($reservations->find($sameRoute['reservation']) == $reservationBefore, 'Linking does not modify the reservation');
$withdrawnAutomatic = $operations->findService($sameRoute['id']);
check($withdrawnAutomatic['closed'] === true && $withdrawnAutomatic['closed_cause'] === 'unplanned_linked' && $withdrawnAutomatic['attention'] === []
    && ! isset($listed('2032-01-27')[$sameRoute['id']]) && isset($listed('2032-01-27', ['closed' => true])[$sameRoute['id']]), 'The automatic mission is withdrawn');
$conflicts(fn () => $operations->assign($sameRoute['mission_id'], (string) Str::uuid(), $withdrawnAutomatic['revision'], opsSpareFleet(), null), 'invalid_transition', 'The same trip cannot be dispatched twice');
check($operational($linked) === ['mission' => 'open', 'planning_status' => 'assigned', 'execution_status' => 'completed'], 'Reservations sees the state of the service that was performed');
$conflicts(fn () => $regularize($reopened, 'regularized', $sameRoute['route_id']), 'route_not_linkable', 'A route regularizes only one service');
foreach ([ReservationStatus::Suspended, ReservationStatus::Cancelled] as $target) {
    try {
        $setStatus($sameRoute['reservation'], 1, $target);
        check(false, 'A performed service must block the reservation change');
    } catch (ReservationConflict $conflict) {
        check($conflict->errorCode === 'service_in_progress', 'The performed service blocks '.$target->value);
    }
}
try {
    $reservations->apply(opsReservationCommand($sameRoute['reservation'], (string) Str::uuid(), 1, '2032-01-27T16:00:00-04:00', 3));
    check(false, 'A performed service must block the reservation edit');
} catch (ReservationConflict $conflict) {
    check($conflict->errorCode === 'service_in_progress', 'The performed service blocks editing the route');
}
$unlinkOperation = (string) Str::uuid();
$unlinked = $regularize($linked, 'investigating', operation: $unlinkOperation);
check($unlinked['reservation_id'] === null && $unlinked['code'] === null && $unlinked['adults'] === 2 && $unlinked['execution_status'] === 'completed' && $unlinked['attention'] === ['unregularized'],
    'Undoing the link restores the unplanned service');
check($regularize($linked, 'investigating', operation: $unlinkOperation) == $unlinked, 'Undo retry is idempotent');
check($operational($sameRoute) === $openPending && $eventTypes($sameRoute) === ['unplanned_unlinked', 'unplanned_linked', 'mission_created'], 'The automatic mission comes back with its history');
$linkHistory = $unplanned->events($goShow['id'], 1)['data'];
check($linkHistory[0]['before']['route_id'] === $sameRoute['route_id'] && $linkHistory[0]['after']['route_id'] === null
    && $linkHistory[1]['after']['reservation_id'] === $sameRoute['reservation'], 'Undoing deletes no link history');

// 16e. A pending linked service follows its reservation exactly like the mission it replaced.
$pendingLink = static function (string $instant, string $declaredAt, bool $assign = true) use ($bookMission, $declare, $regularize, $operations): array {
    $reserved = $bookMission($instant);
    $service = $declare(['scheduledAt' => $declaredAt]);
    if ($assign) {
        $service = $operations->assign($service['mission_id'], (string) Str::uuid(), 1, opsSpareFleet(), null);
    }

    return [$reserved, $regularize($service, 'regularized', $reserved['route_id'])];
};
[$editable, $follower] = $pendingLink('2032-01-27T18:00:00-04:00', '2032-01-27T17:30:00-04:00');
check($follower['scheduled_at'] === '2032-01-27T18:00:00-04:00' && $follower['route_changed'] === true && $follower['attention'] === ['route_changed']
    && $follower['unplanned']['declared_applies'] === false && $operations->events($follower['id'], 1)['data'][0]['changed_fields'] === ['scheduled_at', 'flight', 'lead_name'],
    'A pending assigned service asks for a review of what the reservation says');
$follower = $operations->reviewRoute($follower['mission_id'], (string) Str::uuid(), $follower['revision'], 'Hora de la reserva');
$reservations->apply(opsReservationCommand($editable['reservation'], (string) Str::uuid(), 1, '2032-01-27T19:00:00-04:00'));
$edited = $operations->findService($follower['id']);
check($edited['scheduled_at'] === '2032-01-27T19:00:00-04:00' && $edited['route_changed'] === true && $operations->findService($editable['id'])['closed_cause'] === 'unplanned_linked',
    'Editing the reservation reaches the linked service and not the withdrawn mission');
$reservations->restore(new ReservationRestoreCommand($editable['reservation'], (string) Str::uuid(), 2, 1, 'Vuelve a la primera hora'));
$restored = $operations->findService($follower['id']);
check($restored['scheduled_at'] === '2032-01-27T18:00:00-04:00' && $restored['revision'] === $edited['revision'] + 1 && $restored['route_id'] === $editable['route_id'], 'Restoring a version reaches the linked service');
$setStatus($editable['reservation'], 3, ReservationStatus::Suspended);
$suspended = $operations->findService($follower['id']);
check($suspended['closed'] === true && $suspended['closed_cause'] === 'reservation_suspended' && $operational($editable)['mission'] === 'withdrawn'
    && array_keys(array_filter($listed('2032-01-27'), static fn (array $row): bool => $row['route_id'] === $editable['route_id'])) === [], 'Suspending withdraws the linked service');
$conflicts(fn () => $regularize($suspended, 'investigating'), 'invalid_transition', 'Undoing never revives the trip of a suspended reservation');
$reservations->apply($lifecycleCommand($editable['reservation'], 4, [[$editable['route_id'], '2032-01-27T18:30:00-04:00']], true));
check($operational($editable) === $openPending && $operations->findService($follower['id'])['closed'] === false
    && $operations->findService($editable['id'])['closed_cause'] === 'unplanned_linked', 'Reactivating returns only the linked service, unassigned');
$setStatus($editable['reservation'], 5, ReservationStatus::Cancelled);
check($operations->findService($follower['id'])['closed_cause'] === 'reservation_cancelled' && $operations->findService($follower['id'])['attention'] === [], 'Cancelling withdraws the linked service');
$conflicts(fn () => $regularize($operations->findService($follower['id']), 'investigating'), 'invalid_transition', 'A cancelled reservation keeps its link');

// The review is only asked for when what was dispatched differs from the reservation, and names each difference.
foreach ([[null, []], ['AA901', ['flight']]] as [$declaredFlight, $differs]) {
    $same = $bookMission('2032-01-27T22:00:00-04:00');
    $dispatched = $declare(['scheduledAt' => '2032-01-27T22:00:00-04:00', 'leadName' => 'Titular Ops', 'flight' => $declaredFlight ?? 'AA900']);
    $dispatched = $operations->assign($dispatched['mission_id'], (string) Str::uuid(), 1, opsSpareFleet(), null);
    $dispatched = $regularize($dispatched, 'regularized', $same['route_id']);
    $lastEvent = $operations->events($dispatched['id'], 1)['data'][0];
    check($dispatched['planning_status'] === 'assigned' && $dispatched['route_changed'] === ($differs !== [])
        && $lastEvent['event_type'] === ($differs === [] ? 'assigned' : 'route_changed') && $lastEvent['changed_fields'] === $differs,
        'Linking an assigned service asks for a review only of what differs');
    // Leaves no extra linked service: the query count of the tray is measured below.
    $regularize($dispatched, 'investigating');
}

$twoRoutesId = (string) Str::uuid();
$twoRoutes = $reservations->apply($lifecycleCommand($twoRoutesId, 0, [[null, '2032-01-27T20:00:00-04:00'], [null, '2032-01-27T21:00:00-04:00']]));
[$stays, $removed] = array_column($twoRoutes['routes'], 'id');
$onRemoved = $regularize($declare(['scheduledAt' => '2032-01-27T21:00:00-04:00']), 'regularized', $removed);
check($onRemoved['route_changed'] === false && $onRemoved['planning_status'] === 'unassigned', 'An unassigned linked service needs no review');
$reservations->apply($lifecycleCommand($twoRoutesId, 1, [[$stays, '2032-01-27T20:00:00-04:00']]));
check($operations->findService($onRemoved['id'])['closed_cause'] === 'route_removed' && $serviceOf($stays)['closed'] === false, 'Removing the route withdraws the linked service');
$conflicts(fn () => $regularize($onRemoved, 'investigating'), 'invalid_transition', 'A removed route is not revived');
$cancelledRoute = $bookMission('2032-01-27T22:00:00-04:00');
$setStatus($cancelledRoute['reservation'], 1, ReservationStatus::Cancelled);
$conflicts(fn () => $regularize($unlinked, 'regularized', $cancelledRoute['route_id']), 'route_not_linkable', 'A cancelled reservation regularizes nothing');

// 16f. Branches: the recording branch rules until the reservation does, in the list, the detail, the tray and the events.
$inBranch = static function (?string $branch, callable $work) use ($capabilitiesRef): mixed {
    $capabilitiesRef->branch = $branch;
    try {
        return $work();
    } finally {
        $capabilitiesRef->branch = null;
    }
};
$seenIn = static fn (string $branch, string $id): array => $inBranch($branch, static function () use ($operations, $unplanned, $listed, $id): array {
    $visible = static function (callable $read): bool {
        try {
            $read();
        } catch (OperationNotFound) {
            return false;
        }

        return true;
    };

    return [
        isset($listed('2032-01-28')[$id]), $visible(fn ()             => $operations->findService($id)), in_array($id, array_column($unplanned->list(null, 1)['data'], 'id'), true),
        $visible(fn () => $unplanned->events($id, 1)), $visible(fn () => $operations->events($id, 1)),
    ];
});
$everywhere = array_fill(0, 5, true);
$nowhere = array_fill(0, 5, false);
$clockRef->now = new DateTimeImmutable('2032-01-28T08:00:00-04:00');
$local = $inBranch('branch-a', fn () => $declare(['scheduledAt' => '2032-01-28T09:00:00-04:00']));
$routeA = $inBranch('branch-a', fn () => $bookMission('2032-01-28T09:00:00-04:00'));
$routeB = $inBranch('branch-b', fn () => $bookMission('2032-01-28T09:30:00-04:00'));
check($local['branch_id'] === 'branch-a' && $seenIn('branch-a', $local['id']) === $everywhere && $seenIn('branch-b', $local['id']) === $nowhere, 'An unplanned service belongs to the branch that recorded it');
fails(fn () => $inBranch('branch-b', fn () => $regularize($local, 'investigating')), OperationNotFound::class);
fails(fn () => $inBranch('branch-a', fn () => $regularize($local, 'regularized', $routeB['route_id'])), InvalidArgumentException::class);
$local = $inBranch('branch-a', fn () => $regularize($local, 'regularized', $routeA['route_id']));
$local = $inBranch('branch-a', fn () => $regularize($local, 'investigating'));
$local = $regularize($local, 'regularized', $routeB['route_id']);
check($local['branch_id'] === 'branch-b' && $seenIn('branch-b', $local['id']) === $everywhere && $seenIn('branch-a', $local['id']) === $nowhere, 'Once linked, the branch of the reservation rules');
fails(fn () => $inBranch('branch-b', fn () => $regularize($local, 'investigating')), AccessDenied::class);
check($unplanned->events($local['id'], 1)['data'][0]['after']['status'] === 'regularized', 'A refused undo writes nothing');
$local = $regularize($local, 'investigating');
check($local['branch_id'] === 'branch-a' && $seenIn('branch-a', $local['id']) === $everywhere && $seenIn('branch-b', $local['id']) === $nowhere, 'Undoing returns the service to its original branch');

// 16g. Pagination over both origins, and the tray with the oldest unresolved first.
$mixed = [$local['id'], $routeA['id'], $routeB['id'], ...array_column($listed('2032-01-28'), 'id')];
for ($i = 0; $i < 52; $i++) {
    $mixed[] = $declare(['scheduledAt' => '2032-01-28T10:'.str_pad((string) ($i % 5), 2, '0', STR_PAD_LEFT).':00-04:00'])['id'];
    if ($i % 13 === 0) {
        $mixed[] = $bookMission('2032-01-28T10:02:00-04:00')['id'];
    }
}
$mixed = array_values(array_unique($mixed));
$pages = [$operations->listServices('2032-01-28', [], 1), $operations->listServices('2032-01-28', [], 2)];
$rows = array_merge(...array_column($pages, 'data'));
$expectedRows = $rows;
usort($expectedRows, static fn (array $a, array $b): int => [$a['scheduled_at'], $a['id']] <=> [$b['scheduled_at'], $b['id']]);
$seenIds = array_column($rows, 'id');
check(count($pages[0]['data']) === 50 && $pages[0]['has_more'] === true && $pages[1]['has_more'] === false && $rows === $expectedRows
    && count(array_unique($seenIds)) === count($mixed) && array_diff($mixed, $seenIds) === [], 'Daily pages mix both origins without gaps or duplicates');
$tray = [];
for ($page = 1; $page === 1 || $previousPage['has_more']; $page++) {
    $previousPage = $unplanned->list(null, $page);
    $tray = [...$tray, ...$previousPage['data']];
}
$trayKey = static fn (array $row): array => [
    in_array($row['unplanned']['regularization']['status'], ['pending', 'investigating'], true) ? 0 : 1, $row['unplanned']['declared']['scheduled_at'], $row['id'],
];
$orderedTray = $tray;
usort($orderedTray, static fn (array $a, array $b): int => $trayKey($a) <=> $trayKey($b));
check(array_column($tray, 'id') === array_column($orderedTray, 'id') && $page > 2 && count(array_unique(array_column($tray, 'id')))
    === DB::table('apollo_operations_unplanned_services')->where('operator_id', OPS_OPERATOR)->count(), 'The tray lists every unplanned service once, oldest unresolved first');
check(array_unique(array_map(static fn (array $row): string => $row['unplanned']['regularization']['status'], $unplanned->list('regularized', 1)['data'])) === ['regularized']
    && $unplanned->list('rejected', 1)['data'] === [], 'The tray filters by regularization status');

// 16h. Real races: the automatic mission is the lock that every path takes first.
$raceClock = '2032-01-28T08:00:00-04:00';
$contend = static function (string $mode, array $input, callable $winner, string $wait = 'transactionid'): array {
    $connection = 'apollo-ops-unplanned-'.Str::uuid();
    $process = new Process([PHP_BINARY, __FILE__, $mode], input: json_encode(['operation_id' => (string) Str::uuid(), ...$input, 'connection' => $connection], JSON_THROW_ON_ERROR), timeout: 55);

    return json_decode(postgresContender($process, $connection, $winner, $wait), true, flags: JSON_THROW_ON_ERROR);
};
$linkInput = static fn (array $service, ?string $route, array $extra = []): array => [
    'service_id' => $service['id'], 'route_id' => $route, 'expected_revision' => $service['unplanned']['regularization']['revision'],
    'target'     => $route === null ? 'investigating' : 'regularized', 'now' => $raceClock, 'actor_user_id' => $actorUserId, ...$extra,
];
$race = static fn (): array => [$bookMission('2032-01-28T16:00:00-04:00'), $declare(['origin' => UnplannedOrigin::GoShow, 'scheduledAt' => '2032-01-28T07:00:00-04:00'])];

[$target, $one] = $race();
$two = $declare(['scheduledAt' => '2032-01-28T07:10:00-04:00']);
check($contend('regularize-contender', $linkInput($two, $target['route_id']), fn () => $regularize($one, 'regularized', $target['route_id'])) === ['error' => 'route_not_linkable']
    && $operations->findService($one['id'])['route_id'] === $target['route_id'] && $operations->findService($two['id'])['route_id'] === null
    && count($unplanned->events($two['id'], 1)['data']) === 1, 'Two simultaneous links of a route leave exactly one');

[$target, $one] = $race();
$shared = (string) Str::uuid();
check($contend('regularize-contender', $linkInput($one, $target['route_id'], ['operation_id' => $shared]),
    fn () => $unplanned->regularize($one['id'], $shared, 1, 'regularized', 'Regularización concurrente', null, $target['route_id']), 'advisory') === ['status' => 'regularized']
    && count($unplanned->events($one['id'], 1)['data']) === 2, 'A simultaneous identical retry links once');

[$target, $one] = $race();
check($contend('regularize-contender', $linkInput($one, $target['route_id']),
    fn () => $operations->assign($target['mission_id'], (string) Str::uuid(), 1, opsSpareFleet(), null)) === ['error' => 'route_not_linkable']
    && $operational($target)['planning_status'] === 'assigned', 'An assignment that arrives first keeps the automatic mission');
[$target, $one] = $race();
check(in_array($contend('assign-contender', ['mission_id' => $target['mission_id'], 'expected_revision' => 1], fn () => $regularize($one, 'regularized', $target['route_id']))['error'],
    ['conflict', 'invalid_transition'], true) && $operations->findService($target['id'])['assignment'] === null, 'A link that arrives first prevents the assignment');

[$target, $one] = $race();
check($contend('regularize-contender', $linkInput($one, $target['route_id']), fn () => $setStatus($target['reservation'], 1, ReservationStatus::Cancelled)) === ['error' => 'route_not_linkable']
    && $operations->findService($one['id'])['reservation_id'] === null, 'A cancellation that arrives first prevents the link');
[$target, $one] = $race();
check($contend('cancel-contender', ['reservation_id' => $target['reservation'], 'expected_revision' => 1], fn () => $regularize($one, 'regularized', $target['route_id'])) === ['ok' => true]
    && $operations->findService($one['id'])['closed_cause'] === 'reservation_cancelled' && $operations->findService($target['id'])['closed_cause'] === 'unplanned_linked',
    'A cancellation that waits for the link withdraws the linked service');
[$target, $one] = $race();
$one = $regularize($one, 'regularized', $target['route_id']);
check($contend('cancel-contender', ['reservation_id' => $target['reservation'], 'expected_revision' => 1], fn () => $regularize($one, 'investigating')) === ['ok' => true]
    && $operations->findService($one['id'])['closed'] === false && $operations->findService($target['id'])['closed_cause'] === 'reservation_cancelled',
    'A cancellation that waits for the undo withdraws the automatic mission');

// 16i. SQL invariants, privacy of the events and protected rollback.
[$target, $one] = $race();
$one = $regularize($one, 'regularized', $target['route_id']);
$linkRow = static fn () => DB::table('apollo_operations_regularizations')->where('operator_id', OPS_OPERATOR)->where('service_id', $two['id']);
foreach ([['status' => 'regularized'], ['status' => 'rejected'], ['status' => 'regularized', 'linked_service_id' => $target['id']], ['resolution' => 'Sin rechazar']] as $invalid) {
    fails(fn () => DB::transaction(fn () => $linkRow()->update($invalid)), QueryException::class);
}
foreach (["UPDATE apollo_operations_unplanned_services SET lead_name = 'Otra'", 'DELETE FROM apollo_operations_unplanned_services', 'DELETE FROM apollo_operations_regularizations',
    "UPDATE apollo_operations_regularization_events SET reason = 'Otro'", 'DELETE FROM apollo_operations_regularization_events'] as $statement) {
    fails(fn () => DB::transaction(fn () => DB::statement($statement)), QueryException::class);
}
check(! str_contains(json_encode([$operations->events($goShow['id'], 1), $operations->events($follower['id'], 1)], JSON_THROW_ON_ERROR), 'Pasajera Sin Reserva'), 'Mission events never copy the passenger');
$reservationSide = json_encode([$reservations->find($target['reservation']), $app->make(Vouchers::class)->preview($target['reservation']), $statuses->byRouteIds(OPS_OPERATOR, [$target['route_id']])], JSON_THROW_ON_ERROR);
check(! preg_match('/Pasajera Sin Reserva|Agencia Que Dice|Jefa de turno|go_show|evidence/', $reservationSide), 'Reservations never receives the provisional record');
try {
    $unplannedMigration->down();
    check(false, 'Unplanned services rollback must refuse once there is data');
} catch (QueryException $error) {
    check(str_contains($error->getMessage(), 'Cannot roll back unplanned operations services'), 'Unplanned services rollback explains its refusal');
}
// 17. Control tower. A day of 500 services and the small one that touches the same rules must cost the same queries.
$capabilitiesRef->capabilities = null;
$towerDay = '2032-03-10';
$smallDay = '2032-03-20';
$towerFleet = [];
foreach (range(1, 40) as $n) {
    $towerFleet[] = [$saveDriver(['name' => sprintf('Chofer Torre %02d', $n)])['id'], $saveVehicle(['name' => sprintf('Van Torre %02d', $n), 'plate' => null, 'passengerCapacity' => 6])['id']];
}
$towerTransfers = static function (string $day, int $reservationsCount, int $routes) use ($reservations): void {
    foreach (range(0, $reservationsCount - 1) as $r) {
        $id = (string) Str::uuid();
        $reservations->apply(new ReservationCommand($id, $id, 0,
            new ReservationHeaderInput('Titular Torre '.$r, null, null, 2, 0, 0, [], 'es', null, null, 'office', null, null, null, false, null),
            array_map(static function (int $n) use ($day, $reservationsCount, $r): ReservationRouteInput {
                $minutes = intdiv(($n * $reservationsCount + $r) * 1430, 20 * $reservationsCount);

                return new ReservationRouteInput(OPS_AIRPORT, OPS_LODGING, ReservationText::parseInstant(sprintf('%sT%02d:%02d:00-04:00', $day, intdiv($minutes, 60), $minutes % 60)),
                    $n % 4 === 0 ? 'shared' : 'private', null, RateChoice::pending());
            }, range(0, $routes - 1))));
    }
};
$towerExcursions = static function (string $day, int $count) use ($reservations, $excResCmd, $excSupplierA): void {
    foreach (range(0, $count - 1) as $n) {
        $reservations->apply($excResCmd((string) Str::uuid(), 0, $day, supplier: $n % 3 === 0 ? null : $excSupplierA, pickupTime: sprintf('%02d:%02d', 6 + $n % 14, $n % 60)));
    }
};
$towerUnplanned = static function (string $day, int $count) use ($declare): void {
    foreach (range(0, $count - 1) as $n) {
        $declare(['scheduledAt' => sprintf('%sT%02d:%02d:00-04:00', $day, 5 + $n % 18, $n % 60), 'origin' => $n % 2 === 0 ? UnplannedOrigin::GoShow : UnplannedOrigin::AgencyUrgent]);
    }
};
// Assignments and executions are written at once: 500 real commands would only repeat what sections 3 to 16 prove.
$towerDispatch = static function (string $day) use ($operations, $towerFleet): void {
    $missions = [];
    for ($page = 1; ; $page++) {
        $result = $operations->listServices($day, ['type' => 'transfer'], $page);
        foreach ($result['data'] as $row) {
            if ($row['origin'] === 'reservation') {
                $missions[] = $row['mission_id'];
            }
        }
        if (! $result['has_more']) {
            break;
        }
    }
    foreach ($missions as $n => $mission) {
        if ($n % 5 === 0) {
            continue;
        }
        // One in ten shares driver and vehicle with the service just before it.
        $resource = ($n % 10 === 2 ? $n - 1 : $n) % count($towerFleet);
        [$driver, $vehicle] = $towerFleet[$resource];
        DB::table('apollo_operations_missions')->where('operator_id', OPS_OPERATOR)->where('id', $mission)->update([
            'planning_status'  => 'assigned', 'assignment_kind' => 'own', 'driver_id' => $driver, 'vehicle_id' => $vehicle,
            'driver_name'      => sprintf('Chofer Torre %02d', $resource + 1), 'vehicle_label' => sprintf('Van Torre %02d', $resource + 1),
            'execution_status' => $n % 11 === 7 ? 'completed' : 'pending', 'route_changed' => $n % 11 !== 7 && $n % 7 === 1,
        ]);
    }
};
$measure = static function (callable $work): array {
    DB::flushQueryLog();
    DB::enableQueryLog();
    $started = hrtime(true);
    $work();
    $elapsed = (int) ((hrtime(true) - $started) / 1e6);
    $queries = count(DB::getQueryLog());
    DB::disableQueryLog();

    return ['queries' => $queries, 'ms' => $elapsed];
};
$towerSeed = hrtime(true);
foreach ([[$towerDay, 15, 20, 150, 50], [$smallDay, 1, 8, 2, 2]] as [$day, $bookings, $routes, $tours, $extras]) {
    $clockRef->now = new DateTimeImmutable($day.'T12:00:00-04:00');
    $towerTransfers($day, $bookings, $routes);
    $towerExcursions($day, $tours);
    $towerUnplanned($day, $extras);
    $towerDispatch($day);
}
$linkedOnTheirOwnDate = static function (int $from, int $to) use ($clockRef, $declare, $regularize, $towerTransfers, $towerFleet): void {
    foreach (range($from, $to) as $n) {
        $day = sprintf('2032-04-%02d', $n * 2);
        $clockRef->now = new DateTimeImmutable($day.'T12:00:00-04:00');
        $towerTransfers($day, 1, 1);
        $route = (string) DB::table('apollo_reservation_routes')->where('operator_id', OPS_OPERATOR)->where('business_date', $day)->value('id');
        $service = $regularize($declare(['scheduledAt' => $day.'T13:00:00-04:00']), 'regularized', $route);
        DB::table('apollo_operations_missions')->where('operator_id', OPS_OPERATOR)->where('id', $service['mission_id'])->update([
            'planning_status' => 'assigned', 'assignment_kind' => 'own', 'driver_id' => $towerFleet[0][0], 'vehicle_id' => $towerFleet[0][1],
            'driver_name'     => 'Chofer Torre 01', 'vehicle_label' => 'Van Torre 01', 'route_changed' => true,
        ]);
    }
};
$linkedOnTheirOwnDate(1, 1);
$trayFew = $measure(fn () => $unplanned->list('regularized', 1));
$linkedOnTheirOwnDate(2, 13);
$trayMany = $measure(fn () => $unplanned->list('regularized', 1));
$towerSeeded = (int) ((hrtime(true) - $towerSeed) / 1e6);
$clockRef->now = new DateTimeImmutable($smallDay.'T12:00:00-04:00');
$smallList = $measure(fn () => $operations->listServices($smallDay, [], 1));
$clockRef->now = new DateTimeImmutable($towerDay.'T12:00:00-04:00');
$operations->listServices($towerDay, [], 1);
$towerList = $measure(fn () => $operations->listServices($towerDay, [], 1));
$towerPages = array_map(static fn (int $page): array => $measure(fn () => $operations->listServices($towerDay, [], $page)), range(1, 10));
echo sprintf("Control tower measures: seed %d ms; day of 500 %d queries %d ms on page 1, %d queries and %d ms at most on its 10 pages; small day %d queries; tray %d -> %d queries\n",
    $towerSeeded, $towerList['queries'], $towerList['ms'], max(array_column($towerPages, 'queries')), max(array_column($towerPages, 'ms')), $smallList['queries'], $trayFew['queries'], $trayMany['queries']);
check(max(array_column($towerPages, 'queries')) === TOWER_LIST && $smallList['queries'] === TOWER_LIST, 'A day of 500 services costs the same queries as one of 12');
check($trayFew['queries'] === TOWER_TRAY && $trayMany['queries'] === TOWER_TRAY, 'The tray costs the same queries whatever its dates');

// 17a. Every figure is the number of rows it shows; the priority order neither repeats nor loses rows between pages.
$towerRows = static function (array $filters, ?string $day = null) use ($operations, $towerDay): array {
    $rows = [];
    for ($page = 1; ; $page++) {
        $result = $operations->listServices($day ?? $towerDay, $filters, $page);
        $rows = [...$rows, ...$result['data']];
        if (! $result['has_more']) {
            return ['rows' => $rows, 'pages' => $page, ...$result];
        }
    }
};
$whole = $towerRows([]);
check(count($whole['rows']) === 500 && $whole['pages'] === 10 && array_keys($whole['indicators']) === ServiceIndicators::ALL
    && min($whole['indicators']['next_60'], $whole['indicators']['next_120'], $whole['indicators']['overdue'], $whole['indicators']['unassigned'],
        $whole['indicators']['route_changed'], $whole['indicators']['resource_conflict']) > 0
    && $whole['indicators']['unplanned'] === 50 && $whole['indicators']['unregularized'] === 50, 'The synthetic day fills the indicators');
foreach ([[], ['type' => 'transfer', 'mode' => 'private'], ['planning_status' => 'assigned'], ['driver_id' => $towerFleet[3][0]], ['supplier_id' => $excSupplierA]] as $filters) {
    $scope = $filters === [] ? $whole : $towerRows($filters);
    foreach (ServiceIndicators::ALL as $indicator) {
        $shown = $towerRows([...$filters, 'indicator' => $indicator]);
        check(count($shown['rows']) === $scope['indicators'][$indicator] && $shown['indicators'] === $scope['indicators'], 'Figure and rows match: '.$indicator);
        check(array_filter($shown['rows'], static fn (array $row): bool => ! in_array($indicator, ServiceIndicators::of($row['origin'], $row['execution_status'], $row['attention']), true)) === [],
            'Each row shows why it counts: '.$indicator);
    }
}
$ids = static fn (array $rows): array => array_column($rows, 'id');
$prioritized = $towerRows(['sort' => 'priority'])['rows'];
$expected = $whole['rows'];
$key = static fn (array $row): array => [ServicePriority::tier($row['execution_status'], $row['attention']), new DateTimeImmutable($row['scheduled_at']), $row['id']];
usort($expected, static fn (array $a, array $b): int => $key($a) <=> $key($b));
check(count(array_unique($ids($prioritized))) === 500 && $ids($prioritized) === $ids($expected), 'Priority pages follow the documented order without repeating or losing rows');
check(array_values(array_unique(array_map(static fn (array $row): int => $key($row)[0], $prioritized))) === range(1, 8), 'The synthetic day covers the eight tiers');
check($ids($towerRows(['sort' => 'time'])['rows']) === $ids($whole['rows']), 'Time is the default order');

// 17b. Who performs it: by id, over the whole day, and an unknown id looks like one of another operator.
$byKind = static fn (array $assignees): array => array_count_values(array_column($assignees, 'kind'));
check($byKind($whole['assignees']) === ['driver' => 28, 'supplier' => 1, 'vehicle' => 28]
    && in_array(['kind' => 'driver', 'id' => $towerFleet[3][0], 'name' => 'Chofer Torre 04'], $whole['assignees'], true)
    && $towerRows(['driver_id' => $towerFleet[3][0], 'indicator' => 'overdue'])['assignees'] === $whole['assignees'], 'The choices never shrink with the filters');
$ofDriver = $towerRows(['driver_id' => $towerFleet[3][0]])['rows'];
check($ofDriver !== [] && array_unique(array_column(array_column($ofDriver, 'assignment'), 'driver_id')) === [$towerFleet[3][0]]
    && $ids($towerRows(['vehicle_id' => $towerFleet[3][1]])['rows']) === $ids($ofDriver), 'Driver and vehicle filters show their own services');
foreach ([$foreignDriver, (string) Str::uuid()] as $unknown) {
    $none = $operations->listServices($towerDay, ['driver_id' => $unknown], 1);
    check($none['data'] === [] && array_sum($none['indicators']) === 0 && $none['has_more'] === false && $none['assignees'] === $whole['assignees'], 'An unknown driver shows nothing and reveals nothing');
}
fails(fn () => $operations->listServices($towerDay, ['driver_id' => $towerFleet[3][0], 'vehicle_id' => $towerFleet[3][1]], 1), InvalidArgumentException::class);

// 17c. Withdrawn services raise no indicators; no-show counts; branches see only their own figures and assignees.
fails(fn () => $operations->listServices($towerDay, ['closed' => true, 'indicator' => 'overdue'], 1), InvalidArgumentException::class);
fails(fn () => $operations->listServices($towerDay, ['closed' => true, 'sort' => 'priority'], 1), InvalidArgumentException::class);
check($operations->listServices($towerDay, ['closed' => true], 1)['indicators'] === null, 'Withdrawn services have no indicators');
$branchDay = '2032-03-22';
$clockRef->now = new DateTimeImmutable($branchDay.'T12:00:00-04:00');
foreach (['branch-a' => 2, 'branch-b' => 3] as $branch => $routes) {
    $capabilitiesRef->branch = $branch;
    $towerTransfers($branchDay, 1, $routes);
}
$capabilitiesRef->branch = 'branch-a';
$towerUnplanned($branchDay, 1);
$ofBranch = $operations->listServices($branchDay, [], 1);
$assignFleet($ofBranch['data'][0], $towerFleet[0][0], $towerFleet[0][1]);
$ofBranch = $operations->listServices($branchDay, [], 1);
$capabilitiesRef->branch = 'branch-b';
$ofOther = $operations->listServices($branchDay, [], 1);
$capabilitiesRef->branch = null;
$ofAll = $operations->listServices($branchDay, [], 1);
check([count($ofBranch['data']), $ofBranch['indicators']['unplanned'], $ofBranch['indicators']['unassigned'], count($ofBranch['assignees'])] === [3, 1, 2, 2]
    && [count($ofOther['data']), $ofOther['indicators']['unplanned'], $ofOther['indicators']['unassigned'], $ofOther['assignees']] === [3, 0, 3, []]
    && [count($ofAll['data']), $ofAll['indicators']['unassigned']] === [6, 5], 'Figures and assignees respect the branch');
check($operations->listServices('2032-01-31', ['indicator' => 'no_show'], 1)['data'] !== [], 'No-show is an indicator');
require __DIR__.'/costs.php';
require __DIR__.'/cost-choice.php';
require __DIR__.'/cost-list.php';
require __DIR__.'/cost-list-volume.php';
echo "Apollo operations PostgreSQL sync, transactions, concurrency and audit verified\n";
