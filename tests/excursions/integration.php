<?php

declare(strict_types=1);

use Apollo\Excursions\Application\ExcursionCommand;
use Apollo\Excursions\Application\Excursions;
use Apollo\Excursions\Application\PickupCommand;
use Apollo\Excursions\Contracts\ExcursionDirectory;
use Apollo\Excursions\Domain\ExcursionConflict;
use Apollo\Excursions\Domain\ExcursionInput;
use Apollo\Excursions\Domain\ExcursionNotFound;
use Apollo\Excursions\Domain\PickupInput;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Parties\Application\PartnerDirectory;
use Apollo\Parties\Application\PartyStore;
use Apollo\Parties\Contracts\SupplierDirectory;
use Apollo\Parties\Domain\PartnerDetails;
use Apollo\Parties\Domain\PartyKind;
use Apollo\Parties\Domain\PartyProfile;
use Illuminate\Contracts\Console\Kernel;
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
    fwrite(STDERR, 'Excursions fixture: '.$error::class.' at '.basename($site['file'] ?? $error->getFile()).':'.($site['line'] ?? $error->getLine()).PHP_EOL);
    exit(1);
});
check(str_starts_with((string) getenv('APOLLO_TEST_CONTAINER'), 'apollo-session-')
    && DB::getDriverName() === 'pgsql' && DB::getDatabaseName() === 'apollo_session_test', 'Disposable PostgreSQL required');

const EXC_OPERATOR = 'operator-exc-fixture';
const EXC_OTHER_OPERATOR = 'operator-exc-other';
const EXC_LODGING = '21000000-0000-4000-a000-000000000001';
const EXC_LODGING_INACTIVE = '21000000-0000-4000-a000-000000000002';
const EXC_AIRPORT = '21000000-0000-4000-a000-000000000003';
const EXC_SUP_OK = '22000000-0000-4000-a000-000000000001';
const EXC_SUP_TRANSPORT = '22000000-0000-4000-a000-000000000002';
const EXC_SUP_INACTIVE = '22000000-0000-4000-a000-000000000003';

$bindOperator = static function (string $operator, int $userId, ?array $granted = null) use ($app): void {
    $app->instance(OperatorAccess::class, new class($userId, $operator, $granted) implements OperatorAccess
    {
        public function __construct(private readonly int $userId, private readonly string $operator, private readonly ?array $granted) {}

        public function authorizeAny(array $capabilities): AuthorizedActor
        {
            if ($this->granted !== null && array_intersect($capabilities, $this->granted) === []) {
                throw new AccessDenied;
            }

            return new AuthorizedActor($this->userId, 'c518f09e-fe26-4bd0-90a9-be1262486314', $this->operator, null);
        }
    });
};

$mode = $argv[1] ?? '';
if ($mode === 'pickup-contender' || $mode === 'revise-contender' || $mode === 'pickup-race-contender') {
    $input = json_decode(file_get_contents('php://stdin'), true, flags: JSON_THROW_ON_ERROR);
    $actorUserId = (int) DB::table('users')->orderBy('id')->value('id');
    $bindOperator(EXC_OPERATOR, $actorUserId);
    $excursions = $app->make(Excursions::class);
    DB::select("SELECT set_config('application_name', ?, false)", [$input['connection']]);
    DB::statement("SET lock_timeout = '35s'");

    if ($mode === 'pickup-race-contender') {
        try {
            $excursions->applyPickup(new PickupCommand(
                $input['excursion'],
                $input['id'],
                $input['operation'],
                0,
                new PickupInput(EXC_LODGING, $input['shift'], null, '08:25', 'Race Lobby', null, true),
            ));
            echo json_encode(['status' => 'created'], JSON_THROW_ON_ERROR);
        } catch (InvalidArgumentException) {
            echo json_encode(['status' => 'rejected', 'operation' => $input['operation']], JSON_THROW_ON_ERROR);
        }
        exit;
    }

    if ($mode === 'pickup-contender') {
        try {
            $excursions->applyPickup(new PickupCommand(
                $input['excursion'],
                $input['id'],
                $input['operation'],
                0,
                new PickupInput(EXC_LODGING, null, null, '08:15', 'Main Lobby', null, true),
            ));
            echo json_encode(['status' => 'created'], JSON_THROW_ON_ERROR);
        } catch (ExcursionConflict) {
            echo json_encode(['status' => 'conflict', 'operation' => $input['operation']], JSON_THROW_ON_ERROR);
        }
        exit;
    }

    try {
        $excursions->applyExcursion(new ExcursionCommand(
            $input['excursion'],
            $input['operation'],
            1,
            new ExcursionInput(
                'Contender Revise',
                null,
                true,
                120,
                false,
                true,
                true,
                null,
                null,
                [1, 3, 5],
                [],
                [],
                [['id' => $input['shift'], 'name' => 'Morning', 'departure_time' => '08:00', 'active' => true]],
                [EXC_SUP_OK],
            ),
        ));
        echo json_encode(['status' => 'revised'], JSON_THROW_ON_ERROR);
    } catch (ExcursionConflict) {
        echo json_encode(['status' => 'conflict', 'operation' => $input['operation']], JSON_THROW_ON_ERROR);
    }
    exit;
}

$actorUserId = (int) User::withoutEvents(fn () => User::query()->forceCreate([
    'name'      => 'Synthetic Excursion Actor',
    'email'     => Str::uuid().'@example.invalid',
    'password'  => Hash::make(Str::random(32)),
    'is_active' => true,
])->getKey());
$bindOperator(EXC_OPERATOR, $actorUserId, ['operations.dispatch']);
$canSeeSuppliers = new ReflectionMethod(Excursions::class, 'canSeeSuppliers');
check($canSeeSuppliers->invoke($app->make(Excursions::class)) === true, 'Dispatch alone passes the supplier disclosure check.');
$bindOperator(EXC_OPERATOR, $actorUserId, ['sales.view']);
check($canSeeSuppliers->invoke($app->make(Excursions::class)) === false, 'Sales alone does not pass the supplier disclosure check.');
$bindOperator(EXC_OPERATOR, $actorUserId);
$excursions = $app->make(Excursions::class);

// Seed catalog places and canonical Parties supplier profiles.
DB::table('apollo_catalog_places')->insert([
    ['operator_id' => EXC_OPERATOR, 'id' => EXC_LODGING, 'type' => 'lodging', 'name' => 'Hotel Exc Active', 'aliases' => '[]', 'active' => true, 'revision' => 1],
    ['operator_id' => EXC_OPERATOR, 'id' => EXC_LODGING_INACTIVE, 'type' => 'lodging', 'name' => 'Hotel Exc Closed', 'aliases' => '[]', 'active' => false, 'revision' => 1],
    ['operator_id' => EXC_OPERATOR, 'id' => EXC_AIRPORT, 'type' => 'airport', 'name' => 'Airport Exc', 'aliases' => '[]', 'active' => true, 'revision' => 1],
]);

$partners = $app->make(PartnerDirectory::class);
$profiles = $app->make(PartyStore::class);
$supOkPartner = $partners->create(PartyKind::Supplier, null, new PartnerDetails('Proveedor Exc Ok', null, null, null), $actorUserId);
$supTransportPartner = $partners->create(PartyKind::Supplier, null, new PartnerDetails('Proveedor Transport Only', null, null, null), $actorUserId);
$supInactivePartner = $partners->create(PartyKind::Supplier, null, new PartnerDetails('Proveedor Exc Inactive', null, null, null), $actorUserId);
$supSecondPartner = $partners->create(PartyKind::Supplier, null, new PartnerDetails('Proveedor Exc Extra', null, null, null), $actorUserId);
$supSecondId = '22000000-0000-4000-a000-000000000004';
$profiles->save(EXC_OPERATOR, new PartyProfile(PartyKind::Supplier, EXC_SUP_OK, $supOkPartner->id, null, true, 1, null, ['excursion']));
$profiles->save(EXC_OPERATOR, new PartyProfile(PartyKind::Supplier, $supSecondId, $supSecondPartner->id, null, true, 1, null, ['excursion']));
$profiles->save(EXC_OPERATOR, new PartyProfile(PartyKind::Supplier, EXC_SUP_TRANSPORT, $supTransportPartner->id, null, true, 1, null, ['transport']));
$profiles->save(EXC_OPERATOR, new PartyProfile(PartyKind::Supplier, EXC_SUP_INACTIVE, $supInactivePartner->id, null, false, 1, null, ['excursion']));

/** @var SupplierDirectory $supplierDirectory */
$supplierDirectory = $app->make(SupplierDirectory::class);
$okSup = $supplierDirectory->supplier(EXC_OPERATOR, EXC_SUP_OK);
check($okSup !== null && $okSup['available'] === true && $okSup['services'] === ['excursion'], 'SupplierDirectory resolves active excursion supplier');
$trSup = $supplierDirectory->supplier(EXC_OPERATOR, EXC_SUP_TRANSPORT);
check($trSup !== null && $trSup['available'] === true && $trSup['services'] === ['transport'], 'SupplierDirectory distinguishes transport-only supplier');
check($supplierDirectory->supplier(EXC_OTHER_OPERATOR, EXC_SUP_OK) === null, 'SupplierDirectory isolates operators');
check($supplierDirectory->supplierNames(EXC_OPERATOR, [EXC_SUP_OK, EXC_SUP_INACTIVE])[EXC_SUP_OK] === 'Proveedor Exc Ok', 'SupplierDirectory batch names resolve');

// Create excursion + idempotent replay + conflict checks.
$excId = (string) Str::uuid();
$createOp = $excId;
$shiftAmId = (string) Str::uuid();
$shiftPmId = (string) Str::uuid();
$baseInput = static fn (string $name = 'Tour Isla Saóna', array $suppliers = [EXC_SUP_OK]): ExcursionInput => new ExcursionInput(
    $name,
    "Día completo\nIncluye almuerzo",
    true,
    480,
    true,
    true,
    true,
    2,
    20,
    [1, 3, 5],
    [['starts_on' => '2026-12-01', 'ends_on' => '2027-02-01']],
    ['2026-12-25'],
    [
        ['id' => $shiftAmId, 'name' => 'AM', 'departure_time' => '08:00', 'active' => true],
        ['id' => $shiftPmId, 'name' => 'PM', 'departure_time' => '13:00', 'active' => true],
    ],
    $suppliers,
);

$created = $excursions->applyExcursion(new ExcursionCommand($excId, $createOp, 0, $baseInput()));
check($created['id'] === $excId && $created['revision'] === 1 && count($created['shifts']) === 2, 'Excursion created');

$replayed = $excursions->applyExcursion(new ExcursionCommand($excId, $createOp, 0, $baseInput()));
check($replayed === $created && count($excursions->excursionHistory($excId, 1)['data']) === 1, 'Idempotent replay writes no duplicate history');

fails(fn () => $excursions->applyExcursion(new ExcursionCommand($excId, $createOp, 0, $baseInput('Tour Isla Saóna distinto'))), ExcursionConflict::class);
$dupOp = (string) Str::uuid();
fails(fn () => $excursions->applyExcursion(new ExcursionCommand($dupOp, $dupOp, 0, $baseInput('  TOUR   isla   saona '))), ExcursionConflict::class);
$supTransportCmdId = (string) Str::uuid();
fails(fn () => $excursions->applyExcursion(new ExcursionCommand($supTransportCmdId, $supTransportCmdId, 0, $baseInput('Sup transport', [EXC_SUP_TRANSPORT]))), InvalidArgumentException::class);
$supInactiveCmdId = (string) Str::uuid();
fails(fn () => $excursions->applyExcursion(new ExcursionCommand($supInactiveCmdId, $supInactiveCmdId, 0, $baseInput('Sup inactive', [EXC_SUP_INACTIVE]))), InvalidArgumentException::class);

// Concurrent revision contention on excursion revision 1.
$revRaceExcId = (string) Str::uuid();
$revRaceShiftId = (string) Str::uuid();
$excursions->applyExcursion(new ExcursionCommand($revRaceExcId, $revRaceExcId, 0, new ExcursionInput(
    'Contention Race Exc', null, true, 120, false, true, true, null, null, [1, 3, 5], [], [],
    [['id' => $revRaceShiftId, 'name' => 'Morning', 'departure_time' => '08:00', 'active' => true]],
    [EXC_SUP_OK],
)));
$revConnection = 'apollo-exc-rev-'.Str::uuid();
$revLoserOp = (string) Str::uuid();
$revProcess = new Process([PHP_BINARY, __FILE__, 'revise-contender'], input: json_encode([
    'connection' => $revConnection, 'excursion' => $revRaceExcId, 'shift' => $revRaceShiftId, 'operation' => $revLoserOp,
], JSON_THROW_ON_ERROR), timeout: 55);
$revWinnerOutput = postgresContender(
    $revProcess,
    $revConnection,
    fn () => $excursions->applyExcursion(new ExcursionCommand(
        $revRaceExcId,
        (string) Str::uuid(),
        1,
        new ExcursionInput('Winner Revise', null, true, 120, false, true, true, null, null, [1, 3, 5], [], [], [
            ['id' => $revRaceShiftId, 'name' => 'Morning', 'departure_time' => '08:00', 'active' => true],
        ], [EXC_SUP_OK]),
    )),
    'advisory',
);
check(json_decode($revWinnerOutput, true, flags: JSON_THROW_ON_ERROR) === ['status' => 'conflict', 'operation' => $revLoserOp], 'Concurrent revision contender sees conflict');
check(count($excursions->excursionHistory($revRaceExcId, 1)['data']) === 2, 'Conflicting revision leaves no audit row');

// Concurrent pickup creation vs shift deactivation locks on the same excursion and rejects pickup after deactivation commits.
$raceShiftTwoId = (string) Str::uuid();
$excursions->applyExcursion(new ExcursionCommand($revRaceExcId, (string) Str::uuid(), 2, new ExcursionInput(
    'Winner Revise', null, true, 120, false, true, true, null, null, [1, 3, 5], [], [], [
        ['id' => $revRaceShiftId, 'name' => 'Morning', 'departure_time' => '08:00', 'active' => true],
        ['id' => $raceShiftTwoId, 'name' => 'Afternoon', 'departure_time' => '14:00', 'active' => true],
    ], [EXC_SUP_OK],
)));
$pickupRaceConn = 'apollo-exc-pick-race-'.Str::uuid();
$pickupRaceOp = (string) Str::uuid();
$pickupRaceProcess = new Process([PHP_BINARY, __FILE__, 'pickup-race-contender'], input: json_encode([
    'connection' => $pickupRaceConn, 'excursion' => $revRaceExcId, 'shift' => $raceShiftTwoId, 'id' => $pickupRaceOp, 'operation' => $pickupRaceOp,
], JSON_THROW_ON_ERROR), timeout: 55);
$pickupRaceOut = postgresContender(
    $pickupRaceProcess,
    $pickupRaceConn,
    fn () => $excursions->applyExcursion(new ExcursionCommand(
        $revRaceExcId,
        (string) Str::uuid(),
        3,
        new ExcursionInput('Winner Revise', null, true, 120, false, true, true, null, null, [1, 3, 5], [], [], [
            ['id' => $revRaceShiftId, 'name' => 'Morning', 'departure_time' => '08:00', 'active' => true],
        ], [EXC_SUP_OK]),
    )),
    'advisory',
);
check(json_decode($pickupRaceOut, true, flags: JSON_THROW_ON_ERROR) === ['status' => 'rejected', 'operation' => $pickupRaceOp],
    'Concurrent applyPickup waits on same excursion lock and rejects deactivated shift');
check(DB::table('apollo_excursion_pickups')->where('id', $pickupRaceOp)->doesntExist(), 'Rejected race pickup is not inserted');

// Create a pickup on shiftPmId while active, then omit shiftPmId in revision so it stays retained & inactive.
$pPmBeforeDeactivateId = (string) Str::uuid();
$excursions->applyPickup(new PickupCommand($excId, $pPmBeforeDeactivateId, $pPmBeforeDeactivateId, 0, new PickupInput(EXC_LODGING, $shiftPmId, EXC_SUP_OK, '12:40', 'PM Before Deactivate', null, true)));

// Editing excursion omitting shiftPmId retains shiftPmId as inactive.
$revisedExc = $excursions->applyExcursion(new ExcursionCommand($excId, (string) Str::uuid(), 1, new ExcursionInput(
    'Tour Isla Saóna',
    null,
    true,
    480,
    true,
    true,
    true,
    2,
    20,
    [1, 3, 5],
    [['starts_on' => '2026-12-01', 'ends_on' => '2027-02-01']],
    ['2026-12-25'],
    [['id' => $shiftAmId, 'name' => 'AM', 'departure_time' => '08:00', 'active' => true]],
    [EXC_SUP_OK],
)));
check(count($revisedExc['shifts']) === 2, 'Omitted shift retained in DB');
check($revisedExc['shifts'][1]['id'] === $shiftPmId && $revisedExc['shifts'][1]['active'] === false, 'Omitted shift marked inactive instead of deleted');
$deactivatedPmPickup = $excursions->findPickup($excId, $pPmBeforeDeactivateId);
check($deactivatedPmPickup !== null && $deactivatedPmPickup['active'] === false && $deactivatedPmPickup['revision'] === 2,
    'Deactivating shift cascade-deactivates its active pickups');
$pmPickupHistory = $excursions->pickupHistory($excId, $pPmBeforeDeactivateId, 1)['data'];
check(count($pmPickupHistory) === 2 && $pmPickupHistory[0]['before']['active'] === true && $pmPickupHistory[0]['after']['active'] === false
    && $pmPickupHistory[0]['actor_user_id'] === $actorUserId,
    'Cascade deactivation records before/after pickup history with actor');

// Shift cap: 60 total (active + retained inactive) allowed; 61st rejected with 422.
$capExcId = (string) Str::uuid();
$make20Shifts = static fn (string $prefix): array => array_map(
    static fn (int $n): array => ['id' => null, 'name' => $prefix.' '.$n, 'departure_time' => sprintf('%02d:00', $n % 24), 'active' => true],
    range(1, 20),
);
$capRev1 = $excursions->applyExcursion(new ExcursionCommand($capExcId, $capExcId, 0, new ExcursionInput(
    'Shift Cap Exc', null, true, 120, false, true, true, null, null, [1], [], [], $make20Shifts('Batch1'), [],
)));
check(count($capRev1['shifts']) === 20, 'First batch stores 20 active shifts');
$capRev2 = $excursions->applyExcursion(new ExcursionCommand($capExcId, (string) Str::uuid(), 1, new ExcursionInput(
    'Shift Cap Exc', null, true, 120, false, true, true, null, null, [1], [], [], $make20Shifts('Batch2'), [],
)));
check(count($capRev2['shifts']) === 40, 'Second batch retains 40 shifts');
$capRev3 = $excursions->applyExcursion(new ExcursionCommand($capExcId, (string) Str::uuid(), 2, new ExcursionInput(
    'Shift Cap Exc', null, true, 120, false, true, true, null, null, [1], [], [], $make20Shifts('Batch3'), [],
)));
check(count($capRev3['shifts']) === 60, 'Third batch hits exact 60 total shifts cap');
fails(fn () => $excursions->applyExcursion(new ExcursionCommand($capExcId, (string) Str::uuid(), 3, new ExcursionInput(
    'Shift Cap Exc', null, true, 120, false, true, true, null, null, [1], [], [], [['id' => null, 'name' => 'Overflow', 'departure_time' => '10:00', 'active' => true]], [],
))), InvalidArgumentException::class);

// Deactivating supplier later still allows updating excursion keeping it; removing & re-adding fails.
DB::table('apollo_parties_profiles')->where('id', EXC_SUP_OK)->update(['active' => false]);
$keptDeactivatedSup = $excursions->applyExcursion(new ExcursionCommand($excId, (string) Str::uuid(), 2, new ExcursionInput(
    'Tour Isla Saóna Plus',
    null,
    true,
    480,
    true,
    true,
    true,
    2,
    20,
    [1, 3, 5],
    [['starts_on' => '2026-12-01', 'ends_on' => '2027-02-01']],
    ['2026-12-25'],
    [['id' => $shiftAmId, 'name' => 'AM', 'departure_time' => '08:00', 'active' => true]],
    [EXC_SUP_OK],
)));
check($keptDeactivatedSup['revision'] === 3, 'Existing inactive supplier preserved across revision');
DB::table('apollo_parties_profiles')->where('id', EXC_SUP_OK)->update(['active' => true]);

// Pickup creation validation & concurrent nullable-tuple uniqueness contention.
$badAirportPickup = (string) Str::uuid();
$badClosedPickup = (string) Str::uuid();
$badShiftPickup = (string) Str::uuid();
$badForeignSupPickup = (string) Str::uuid();
fails(fn () => $excursions->applyPickup(new PickupCommand($excId, $badAirportPickup, $badAirportPickup, 0, new PickupInput(EXC_AIRPORT, null, null, '08:00', 'Gate 1', null, true))), InvalidArgumentException::class);
fails(fn () => $excursions->applyPickup(new PickupCommand($excId, $badClosedPickup, $badClosedPickup, 0, new PickupInput(EXC_LODGING_INACTIVE, null, null, '08:00', 'Lobby', null, true))), InvalidArgumentException::class);
fails(fn () => $excursions->applyPickup(new PickupCommand($excId, $badShiftPickup, $badShiftPickup, 0, new PickupInput(EXC_LODGING, $shiftPmId, null, '08:00', 'Lobby', null, true))), InvalidArgumentException::class);
fails(fn () => $excursions->applyPickup(new PickupCommand($excId, $badForeignSupPickup, $badForeignSupPickup, 0, new PickupInput(EXC_LODGING, null, $supSecondId, '08:00', 'Lobby', null, true))), InvalidArgumentException::class);

$pickupConnection = 'apollo-exc-pick-'.Str::uuid();
$pickupLoserOp = (string) Str::uuid();
$pickupProcess = new Process([PHP_BINARY, __FILE__, 'pickup-contender'], input: json_encode([
    'connection' => $pickupConnection, 'excursion' => $excId, 'id' => $pickupLoserOp, 'operation' => $pickupLoserOp,
], JSON_THROW_ON_ERROR), timeout: 55);
$pickupWinnerOp = (string) Str::uuid();
$pickupContenderOut = postgresContender(
    $pickupProcess,
    $pickupConnection,
    fn () => $excursions->applyPickup(new PickupCommand($excId, $pickupWinnerOp, $pickupWinnerOp, 0, new PickupInput(EXC_LODGING, null, null, '08:15', 'Main Lobby', null, true))),
    'advisory',
);
check(json_decode($pickupContenderOut, true, flags: JSON_THROW_ON_ERROR) === ['status' => 'conflict', 'operation' => $pickupLoserOp], 'Duplicate nullable active pickup blocked concurrently with conflict');
check(DB::table('apollo_excursion_changes')->where('operation_id', $pickupLoserOp)->count() === 0, 'Conflicting concurrent pickup insert leaves zero audit rows');

// Removing a supplier from the excursion cascade-deactivates its pickups and frees the active unique slot.
$excursions->applyExcursion(new ExcursionCommand($excId, (string) Str::uuid(), 3, new ExcursionInput(
    'Tour Isla Saóna Plus', null, true, 480, true, true, true, 2, 20, [1, 3, 5],
    [['starts_on' => '2026-12-01', 'ends_on' => '2027-02-01']], ['2026-12-25'],
    [['id' => $shiftAmId, 'name' => 'AM', 'departure_time' => '08:00', 'active' => true]],
    [EXC_SUP_OK, $supSecondId],
)));
$pExtraSupId = (string) Str::uuid();
$excursions->applyPickup(new PickupCommand($excId, $pExtraSupId, $pExtraSupId, 0, new PickupInput(EXC_LODGING, null, $supSecondId, '07:45', 'Sup Extra Slot', null, true)));
$excursions->applyExcursion(new ExcursionCommand($excId, (string) Str::uuid(), 4, new ExcursionInput(
    'Tour Isla Saóna Plus', null, true, 480, true, true, true, 2, 20, [1, 3, 5],
    [['starts_on' => '2026-12-01', 'ends_on' => '2027-02-01']], ['2026-12-25'],
    [['id' => $shiftAmId, 'name' => 'AM', 'departure_time' => '08:00', 'active' => true]],
    [EXC_SUP_OK],
)));
$pExtraAfter = $excursions->findPickup($excId, $pExtraSupId);
check($pExtraAfter !== null && $pExtraAfter['active'] === false && $pExtraAfter['revision'] === 2, 'Removing supplier deactivates its pickup');
fails(fn () => $excursions->applyPickup(new PickupCommand($excId, $pExtraSupId, (string) Str::uuid(), 2, new PickupInput(EXC_LODGING, null, $supSecondId, '07:45', 'Sup Extra Slot', null, true))), InvalidArgumentException::class);
$excursions->applyExcursion(new ExcursionCommand($excId, (string) Str::uuid(), 5, new ExcursionInput(
    'Tour Isla Saóna Plus', null, true, 480, true, true, true, 2, 20, [1, 3, 5],
    [['starts_on' => '2026-12-01', 'ends_on' => '2027-02-01']], ['2026-12-25'],
    [['id' => $shiftAmId, 'name' => 'AM', 'departure_time' => '08:00', 'active' => true]],
    [EXC_SUP_OK, $supSecondId],
)));
$pExtraReplacementId = (string) Str::uuid();
$pExtraReplacement = $excursions->applyPickup(new PickupCommand($excId, $pExtraReplacementId, $pExtraReplacementId, 0, new PickupInput(EXC_LODGING, null, $supSecondId, '07:50', 'Sup Extra Replaced', null, true)));
check($pExtraReplacement['active'] === true, 'Freed unique pickup slot allows creating a replacement active pickup');
$excursions->applyExcursion(new ExcursionCommand($excId, (string) Str::uuid(), 6, new ExcursionInput(
    'Tour Isla Saóna Plus', null, true, 480, true, true, true, 2, 20, [1, 3, 5],
    [['starts_on' => '2026-12-01', 'ends_on' => '2027-02-01']], ['2026-12-25'],
    [['id' => $shiftAmId, 'name' => 'AM', 'departure_time' => '08:00', 'active' => true]],
    [EXC_SUP_OK],
)));

// PickupPriority via ExcursionDirectory contract across all levels.
$pShiftOnlyId = (string) Str::uuid();
$pSupOnlyId = (string) Str::uuid();
$pExactId = (string) Str::uuid();
$pickupShiftOnly = $excursions->applyPickup(new PickupCommand($excId, $pShiftOnlyId, $pShiftOnlyId, 0, new PickupInput(EXC_LODGING, $shiftAmId, null, '08:05', 'Shift Only', null, true)));
$pickupSupplierOnly = $excursions->applyPickup(new PickupCommand($excId, $pSupOnlyId, $pSupOnlyId, 0, new PickupInput(EXC_LODGING, null, EXC_SUP_OK, '08:00', 'Supplier Only', null, true)));
$pickupExact = $excursions->applyPickup(new PickupCommand($excId, $pExactId, $pExactId, 0, new PickupInput(EXC_LODGING, $shiftAmId, EXC_SUP_OK, '07:55', 'Shift+Supplier', null, true)));

/** @var ExcursionDirectory $directory */
$directory = $app->make(ExcursionDirectory::class);
$avail = $directory->availability(EXC_OPERATOR, $excId, '2026-12-21', 2, 0, 0);
check($avail !== null && $avail['available'] === true && count($avail['shifts']) === 1 && $avail['shifts'][0]['id'] === $shiftAmId, 'ExcursionDirectory availability returns active shift only');
check($directory->pickup(EXC_OPERATOR, $excId, EXC_LODGING, $shiftAmId, EXC_SUP_OK)['id'] === $pickupExact['id'], 'Directory picks shift+supplier first');
check($directory->pickup(EXC_OPERATOR, $excId, EXC_LODGING, null, EXC_SUP_OK)['id'] === $pickupSupplierOnly['id'], 'Directory picks supplier-only when shift null');
check($directory->pickup(EXC_OPERATOR, $excId, EXC_LODGING, $shiftAmId, null)['id'] === $pickupShiftOnly['id'], 'Directory picks shift-only when supplier null');
check($directory->pickup(EXC_OPERATOR, $excId, EXC_LODGING, null, null)['pickup_time'] === '08:15', 'Directory falls back to general');
check($directory->pickup(EXC_OPERATOR, $excId, EXC_LODGING, $shiftPmId, EXC_SUP_OK) === null, 'Directory returns null when requested shift is deactivated even with tied pickup');
check($directory->pickup(EXC_OPERATOR, $excId, EXC_LODGING, $shiftPmId, null) === null, 'Directory returns null instead of falling back on deactivated shift');
check($directory->pickup(EXC_OPERATOR, $excId, EXC_LODGING, $revRaceShiftId, null) === null, 'Directory returns null for foreign excursion shift');
check($directory->pickup(EXC_OPERATOR, $excId, EXC_AIRPORT, $shiftAmId, EXC_SUP_OK) === null, 'Directory returns null when no pickup matches');

// Inactive excursion returns null on ExcursionDirectory::pickup even with matching active general pickup.
$excursions->applyExcursion(new ExcursionCommand($excId, (string) Str::uuid(), 7, new ExcursionInput(
    'Tour Isla Saóna Plus', null, false, 480, true, true, true, 2, 20, [1, 3, 5],
    [['starts_on' => '2026-12-01', 'ends_on' => '2027-02-01']], ['2026-12-25'],
    [['id' => $shiftAmId, 'name' => 'AM', 'departure_time' => '08:00', 'active' => true]],
    [EXC_SUP_OK],
)));
check($directory->pickup(EXC_OPERATOR, $excId, EXC_LODGING, null, null) === null, 'Directory returns null for inactive excursion');

// Foreign operator isolation on service & contract.
$bindOperator(EXC_OTHER_OPERATOR, $actorUserId);
$foreignExcursions = $app->make(Excursions::class);
fails(fn () => $foreignExcursions->findExcursion($excId), ExcursionNotFound::class);
check($directory->availability(EXC_OTHER_OPERATOR, $excId, '2026-12-21', 2, 0, 0) === null, 'Contract hides foreign excursion');
check($directory->pickup(EXC_OTHER_OPERATOR, $excId, EXC_LODGING, $shiftAmId, EXC_SUP_OK) === null, 'Contract hides foreign pickup');

// PostgreSQL immutability triggers reject DELETE on entity/shifts/pickups and UPDATE/DELETE on changes.
$sqlStateFails = static function (callable $fn, string $label): void {
    try {
        $fn();
        check(false, 'Expected QueryException for '.$label);
    } catch (QueryException $error) {
        check($error->getCode() === '23514', $label.' failed with expected SQLSTATE 23514 (got '.$error->getCode().')');
    }
};
$sqlStateFails(fn () => DB::table('apollo_excursions')->where('id', $excId)->delete(), 'DELETE apollo_excursions');
$sqlStateFails(fn () => DB::table('apollo_excursion_shifts')->where('excursion_id', $excId)->delete(), 'DELETE apollo_excursion_shifts');
$sqlStateFails(fn () => DB::table('apollo_excursion_pickups')->where('id', $pickupExact['id'])->delete(), 'DELETE apollo_excursion_pickups');
$sqlStateFails(fn () => DB::table('apollo_excursion_changes')->where('operation_id', $createOp)->update(['fingerprint' => str_repeat('b', 64)]), 'UPDATE apollo_excursion_changes');
$sqlStateFails(fn () => DB::table('apollo_excursion_changes')->where('operation_id', $createOp)->delete(), 'DELETE apollo_excursion_changes');

echo "Apollo excursions PostgreSQL constraints, uniqueness, concurrency and audit verified\n";
