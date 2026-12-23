<?php

declare(strict_types=1);

use Apollo\Excursions\Application\ExcursionCommand;
use Apollo\Excursions\Application\Excursions;
use Apollo\Excursions\Domain\ExcursionInput;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Identity\Contracts\OperatorMembers;
use Apollo\Parties\Application\PartnerDirectory;
use Apollo\Parties\Application\PartyStore;
use Apollo\Parties\Contracts\SupplierRead;
use Apollo\Parties\Domain\PartnerDetails;
use Apollo\Parties\Domain\PartyKind;
use Apollo\Parties\Domain\PartyProfile;
use Apollo\Rates\Application\TransferRateCommand;
use Apollo\Rates\Application\TransferRates;
use Apollo\Rates\Contracts\TransferRateOptions;
use Apollo\Rates\Contracts\TransferRateSearch;
use Apollo\Rates\Domain\TransferTerms;
use Apollo\Reservations\Application\ReservationCommand;
use Apollo\Reservations\Application\ReservationConflict;
use Apollo\Reservations\Application\ReservationNotFound;
use Apollo\Reservations\Application\Reservations;
use Apollo\Reservations\Domain\ExcursionReservationInput;
use Apollo\Reservations\Domain\RateChoice;
use Apollo\Reservations\Domain\ReservationHeaderInput;
use Apollo\Reservations\Domain\ReservationRouteInput;
use Apollo\Reservations\Domain\ReservationText;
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
    fwrite(STDERR, 'Reservations fixture: '.$error::class.' at '.basename($site['file'] ?? $error->getFile()).':'.($site['line'] ?? $error->getLine()).PHP_EOL);
    exit(1);
});
check(str_starts_with((string) getenv('APOLLO_TEST_CONTAINER'), 'apollo-session-')
    && DB::getDriverName() === 'pgsql' && DB::getDatabaseName() === 'apollo_session_test', 'Disposable PostgreSQL required');

const RES_OPERATOR = 'operator-res-fixture';
const RES_AIRPORT = '6bc2c1c8-f340-401d-811b-9173a47c5e33';
const RES_LODGING = '7411b15b-2200-4a85-99e4-48df3c964f51';
const RES_ZONE = '88b34034-f6ed-43c3-b4be-c919558a9bf7';
const RES_RATE = '99b34034-f6ed-43c3-b4be-c919558a9bf7';

$reservationAccess = new class implements OperatorAccess
{
    public string $operator = RES_OPERATOR;

    public bool $showSuppliers = true;

    public function authorizeAny(array $capabilities): AuthorizedActor
    {
        if (! $this->showSuppliers && $capabilities === SupplierRead::CAPABILITIES) {
            throw new AccessDenied;
        }

        return new AuthorizedActor(1, 'b518f09e-fe26-4bd0-90a9-be1262486314', $this->operator, null);
    }
};
$app->instance(OperatorAccess::class, $reservationAccess);
$reservations = $app->make(Reservations::class);

function reservationCommand(string $id, string $operation, int $expectedRevision, string $instant, RateChoice $choice, string $holder = 'Synthetic Holder'): ReservationCommand
{
    $routeId = $expectedRevision === 0 ? null : DB::table('apollo_reservation_routes')
        ->where('operator_id', RES_OPERATOR)->where('reservation_id', $id)->where('position', 1)->value('id');

    return new ReservationCommand(
        $id,
        $operation,
        $expectedRevision,
        new ReservationHeaderInput($holder, null, null, 2, 0, 0, [], null, null, null, 'office', null, null, null, false, null),
        [new ReservationRouteInput(RES_AIRPORT, RES_LODGING, ReservationText::parseInstant($instant), 'private', null, $choice, $routeId)],
    );
}

if (($argv[1] ?? '') === 'create-contender') {
    $input = json_decode(file_get_contents('php://stdin'), true, flags: JSON_THROW_ON_ERROR);
    DB::select("SELECT set_config('application_name', ?, false)", [$input['connection']]);
    DB::statement("SET lock_timeout = '35s'");
    $created = $reservations->apply(reservationCommand(
        $input['id'],
        $input['id'],
        0,
        '2031-01-01T14:00:00-04:00',
        RateChoice::authorized(RES_RATE, 1),
        'Contender Create',
    ));
    echo json_encode(['id' => $created['id'], 'code' => $created['code']], JSON_THROW_ON_ERROR);
    exit;
}

if (($argv[1] ?? '') === 'edit-contender') {
    $input = json_decode(file_get_contents('php://stdin'), true, flags: JSON_THROW_ON_ERROR);
    DB::select("SELECT set_config('application_name', ?, false)", [$input['connection']]);
    DB::statement("SET lock_timeout = '35s'");
    try {
        $reservations->apply(reservationCommand(
            $input['target'],
            $input['operation'],
            1,
            '2031-01-01T14:00:00-04:00',
            RateChoice::keep(),
            'Contender Edit',
        ));
        check(false, 'Competing edit with stale revision must fail');
    } catch (ReservationConflict $conflict) {
        echo json_encode(['error' => $conflict->errorCode], JSON_THROW_ON_ERROR);
    }
    exit;
}

// OperatorMembers contract: active internal members only, no technical-support, expired, disabled or foreign.
$createUser = static fn (string $name, bool $active = true): int => (int) User::withoutEvents(fn () => User::query()->forceCreate([
    'name' => $name, 'email' => Str::uuid().'@example.invalid', 'password' => Hash::make(Str::random(32)), 'is_active' => $active,
])->getKey());

$repA = $createUser('Rep Alpha');
$repB = $createUser('Rep Beta');
$repSupport = $createUser('Rep Support');
$repExpired = $createUser('Rep Expired');
$repDisabled = $createUser('Rep Disabled', false);
$repForeign = $createUser('Rep Foreign');
$now = time();
DB::table('apollo_identity_memberships')->insert([
    ['id' => (string) Str::uuid(), 'user_id' => $repA, 'operator_id' => RES_OPERATOR, 'profile' => 'reservations', 'package_version' => 1, 'active' => true, 'starts_at' => gmdate('c', $now - 60), 'ends_at' => null, 'support_ticket' => null],
    ['id' => (string) Str::uuid(), 'user_id' => $repA, 'operator_id' => RES_OPERATOR, 'profile' => 'sales', 'package_version' => 1, 'active' => true, 'starts_at' => gmdate('c', $now - 60), 'ends_at' => null, 'support_ticket' => null],
    ['id' => (string) Str::uuid(), 'user_id' => $repB, 'operator_id' => RES_OPERATOR, 'profile' => 'operations', 'package_version' => 1, 'active' => true, 'starts_at' => gmdate('c', $now - 60), 'ends_at' => null, 'support_ticket' => null],
    ['id' => (string) Str::uuid(), 'user_id' => $repSupport, 'operator_id' => RES_OPERATOR, 'profile' => 'technical-support', 'package_version' => 1, 'active' => true, 'starts_at' => gmdate('c', $now - 60), 'ends_at' => gmdate('c', $now + 3600), 'support_ticket' => 'SUP-1'],
    ['id' => (string) Str::uuid(), 'user_id' => $repExpired, 'operator_id' => RES_OPERATOR, 'profile' => 'reservations', 'package_version' => 1, 'active' => true, 'starts_at' => gmdate('c', $now - 120), 'ends_at' => gmdate('c', $now - 10), 'support_ticket' => null],
    ['id' => (string) Str::uuid(), 'user_id' => $repDisabled, 'operator_id' => RES_OPERATOR, 'profile' => 'reservations', 'package_version' => 1, 'active' => true, 'starts_at' => gmdate('c', $now - 60), 'ends_at' => null, 'support_ticket' => null],
    ['id' => (string) Str::uuid(), 'user_id' => $repForeign, 'operator_id' => 'operator-other', 'profile' => 'reservations', 'package_version' => 1, 'active' => true, 'starts_at' => gmdate('c', $now - 60), 'ends_at' => null, 'support_ticket' => null],
]);
$members = $app->make(OperatorMembers::class);
check($members->list(RES_OPERATOR) === [['id' => $repA, 'name' => 'Rep Alpha'], ['id' => $repB, 'name' => 'Rep Beta']], 'OperatorMembers deduplicates and excludes non-internal/inactive members');
check($members->isActive(RES_OPERATOR, $repA) && $members->isActive(RES_OPERATOR, $repB), 'Active internal members pass isActive');
check(! $members->isActive(RES_OPERATOR, $repSupport) && ! $members->isActive(RES_OPERATOR, $repExpired)
    && ! $members->isActive(RES_OPERATOR, $repDisabled) && ! $members->isActive(RES_OPERATOR, $repForeign), 'Support, expired, disabled and foreign fail isActive');

// Catalog + Rate fixtures.
DB::table('apollo_catalog_zones')->insert([
    'operator_id' => RES_OPERATOR, 'id' => RES_ZONE, 'name' => 'Synthetic Res Zone', 'code' => 'RES-ZONE', 'active' => true, 'revision' => 1,
]);
DB::table('apollo_catalog_places')->insert([
    ['operator_id' => RES_OPERATOR, 'id' => RES_AIRPORT, 'name' => 'Synthetic Airport', 'type' => 'airport', 'aliases' => '[]', 'active' => true, 'revision' => 1],
    ['operator_id' => RES_OPERATOR, 'id' => RES_LODGING, 'name' => 'Synthetic Lodging', 'type' => 'lodging', 'aliases' => '[]', 'active' => true, 'revision' => 1],
]);
DB::table('apollo_catalog_place_zones')->insert([
    'operator_id' => RES_OPERATOR, 'place_id' => RES_LODGING, 'zone_id' => RES_ZONE, 'starts_on' => '2031-01-01', 'ends_on' => '2031-02-01',
]);
$app->make(TransferRates::class)->apply(new TransferRateCommand(RES_RATE, RES_RATE, 0, new TransferTerms(
    RES_AIRPORT, RES_ZONE, 'private', 'SUV', 4, 'service', 'USD', '75.00', '2031-01-01', '2031-02-01', null, true,
)));
$rateOptions = $app->make(TransferRateOptions::class);
check(count($rateOptions->options(RES_OPERATOR, new TransferRateSearch(RES_AIRPORT, RES_ZONE, '2031-01-01', 'private', 2))) === 1,
    'Own operator TransferRateOptions returns matching rate');
check($rateOptions->options('operator-other', new TransferRateSearch(RES_AIRPORT, RES_ZONE, '2031-01-01', 'private', 2)) === [],
    'Foreign operator TransferRateOptions returns empty list');

// Midnight boundary in America/Santo_Domingo: 2031-01-01T03:59:59Z is 2030-12-31 (no zone/rate -> pending allowed, authorized rejected).
$midnightAuthOp = (string) Str::uuid();
try {
    $reservations->apply(reservationCommand($midnightAuthOp, $midnightAuthOp, 0, '2031-01-01T03:59:59Z', RateChoice::authorized(RES_RATE, 1)));
    check(false, 'Rate starting 2031-01-01 cannot match 2030-12-31 Santo Domingo date');
} catch (ReservationConflict $conflict) {
    check($conflict->errorCode === 'rate_changed', 'Midnight boundary before start rejects authorized rate');
}
$midnightPendingOp = (string) Str::uuid();
$midnightPending = $reservations->apply(reservationCommand($midnightPendingOp, $midnightPendingOp, 0, '2031-01-01T03:59:59Z', RateChoice::pending()));
check($midnightPending['code'] === 'R-000001'
    && $midnightPending['routes'][0]['scheduled_at'] === '2030-12-31T23:59:59-04:00'
    && $midnightPending['routes'][0]['business_date'] === '2030-12-31'
    && $midnightPending['routes'][0]['rate_status'] === 'pending', 'Midnight before 04:00Z projects to previous day -04:00');

// Two simultaneous creates get distinct sequential codes.
$firstId = (string) Str::uuid();
$secondId = (string) Str::uuid();
$createConn = 'apollo-res-create-'.Str::uuid();
$createProc = new Process([PHP_BINARY, __FILE__, 'create-contender'], input: json_encode(['id' => $secondId, 'connection' => $createConn], JSON_THROW_ON_ERROR), timeout: 55);
$winnerCreate = null;
$contenderCreateJson = postgresContender($createProc, $createConn, function () use (&$winnerCreate, $reservations, $firstId): void {
    $winnerCreate = $reservations->apply(reservationCommand($firstId, $firstId, 0, '2031-01-01T04:00:00Z', RateChoice::authorized(RES_RATE, 1), 'Winner Create'));
}, 'transactionid');
$contenderCreate = json_decode($contenderCreateJson, true, flags: JSON_THROW_ON_ERROR);
check($winnerCreate['code'] !== $contenderCreate['code']
    && in_array($winnerCreate['code'], ['R-000002', 'R-000003'], true)
    && in_array($contenderCreate['code'], ['R-000002', 'R-000003'], true), 'Two simultaneous creates receive distinct sequential codes');

// Two simultaneous edits with the same expected_revision: one wins, the other gets conflict.
$editConn = 'apollo-res-edit-'.Str::uuid();
$loserOp = (string) Str::uuid();
$editProc = new Process([PHP_BINARY, __FILE__, 'edit-contender'], input: json_encode(['target' => $firstId, 'operation' => $loserOp, 'connection' => $editConn], JSON_THROW_ON_ERROR), timeout: 55);
$edited = null;
$contenderEditJson = postgresContender($editProc, $editConn, function () use (&$edited, $reservations, $firstId): void {
    $edited = $reservations->apply(reservationCommand($firstId, (string) Str::uuid(), 1, '2031-01-01T04:00:00Z', RateChoice::keep(), 'Winner Edit'));
}, 'transactionid');
check($edited['revision'] === 2 && json_decode($contenderEditJson, true, flags: JSON_THROW_ON_ERROR) === ['error' => 'conflict'], 'Simultaneous edit conflict');
check(DB::table('apollo_reservation_changes')->where('operation_id', $loserOp)->doesntExist(), 'Losing edit leaves no audit event');

// SQL append-only triggers & constraints.
foreach ([
    fn () => DB::table('apollo_reservation_changes')->where('entity_id', $firstId)->update(['actor_user_id' => 9999]),
    fn () => DB::table('apollo_reservation_changes')->where('entity_id', $firstId)->delete(),
    fn () => DB::table('apollo_reservations')->where('id', $firstId)->delete(),
    fn () => DB::table('apollo_reservation_routes')->where('reservation_id', $firstId)->delete(),
    fn () => DB::table('apollo_reservation_sequences')->where('operator_id', RES_OPERATOR)->delete(),
] as $statement) {
    try {
        $statement();
        check(false, 'Reservations and changes must reject rewriting or deletion');
    } catch (QueryException $error) {
        check($error->getCode() === '23514', 'Append-only SQL constraint');
    }
}

// List pagination (25 per page) and (scheduled_at, id) tie-break ordering.
$tiedIds = [];
for ($i = 0; $i < 26; $i++) {
    $rid = (string) Str::uuid();
    $tiedIds[] = $rid;
    $reservations->apply(reservationCommand($rid, $rid, 0, '2031-01-15T12:00:00-04:00', RateChoice::authorized(RES_RATE, 1), 'Paged '.$i));
}
$page1 = $reservations->list(['date_from' => '2031-01-15', 'date_to' => '2031-01-15'], 1);
$page2 = $reservations->list(['date_from' => '2031-01-15', 'date_to' => '2031-01-15'], 2);
check(count($page1['data']) === 25 && $page1['has_more'] === true, 'Page 1 returns 25 items with has_more=true');
check(count($page2['data']) === 1 && $page2['has_more'] === false, 'Page 2 returns remaining 1 item with has_more=false');
$allPagedIds = array_merge(array_column($page1['data'], 'id'), array_column($page2['data'], 'id'));
sort($tiedIds, SORT_STRING);
check($allPagedIds === $tiedIds, 'Same scheduled_at breaks ties by reservation id ascending');

// A pre-upgrade revision stores classification and has no route overrides or effective travelers.
$legacyOperationId = (string) Str::uuid();
$legacyCommand = reservationCommand($firstId, $legacyOperationId, 2, '2031-01-01T04:00:00Z', RateChoice::keep(), 'Legacy Holder');
$legacyRouteIntent = array_diff_key($legacyCommand->routes[0]->fingerprintData(), [
    'id' => null, 'lead_name' => null, 'adults' => null, 'children' => null, 'infants' => null,
]);
$legacyBefore = $edited;
unset($legacyBefore['type']);
$legacyBefore['routes'][0] = [
    ...array_diff_key($edited['routes'][0], [
        'kind' => null, 'lead_name' => null, 'adults' => null, 'children' => null, 'infants' => null, 'effective' => null,
    ]),
    'classification' => 'arrival',
];
$legacyAfter = [...$legacyBefore, 'holder_name' => 'Legacy Holder', 'revision' => 3];
DB::table('apollo_reservations')->where('operator_id', RES_OPERATOR)->where('id', $firstId)
    ->update(['holder_name' => $legacyAfter['holder_name'], 'revision' => $legacyAfter['revision']]);
DB::table('apollo_reservation_changes')->insert([
    'operator_id'         => RES_OPERATOR,
    'operation_id'        => $legacyOperationId,
    'entity_id'           => $firstId,
    'actor_user_id'       => 1,
    'actor_membership_id' => 'b518f09e-fe26-4bd0-90a9-be1262486314',
    'fingerprint'         => hash('sha256', json_encode([
        $firstId, 2, $legacyCommand->header->fingerprintData(), $legacyRouteIntent,
    ], JSON_THROW_ON_ERROR)),
    'before'              => json_encode($legacyBefore, JSON_THROW_ON_ERROR),
    'after'               => json_encode($legacyAfter, JSON_THROW_ON_ERROR),
    'occurred_at'         => gmdate('c'),
]);
$legacyEvent = array_column($reservations->history($firstId, 1)['data'], null, 'operation_id')[$legacyOperationId];
foreach (['before' => $legacyBefore, 'after' => $legacyAfter] as $side => $snapshot) {
    $legacyRoute = $legacyEvent[$side]['routes'][0];
    check($legacyEvent[$side]['type'] === 'transfer' && $legacyRoute['kind'] === 'arrival' && ! array_key_exists('classification', $legacyRoute)
        && array_intersect_key($legacyRoute, $legacyCommand->routes[0]->overrides()) === $legacyCommand->routes[0]->overrides()
        && $legacyRoute['effective'] === ['lead_name' => $snapshot['holder_name'], 'adults' => 2, 'children' => 0, 'infants' => 0],
        'Legacy history projects the route using the header from its own revision');
}
$legacyReplay = $reservations->apply($legacyCommand);
check($legacyReplay['revision'] === 3 && $legacyReplay['routes'][0] === $legacyEvent['after']['routes'][0],
    'Replay accepts the stored pre-upgrade fingerprint with the existing route ID');

$excursionMigration = require $root.'/modules/Apollo/Reservations/database/migrations/2026_12_22_000001_support_excursion_reservations.php';
$transferBeforeRollback = $reservations->find($firstId);
$excursionMigration->down();
check(! DB::getSchemaBuilder()->hasTable('apollo_reservation_excursions')
    && ! DB::getSchemaBuilder()->hasColumn('apollo_reservation_routes', 'reservation_type'), 'Rollback removes excursion schema');
$excursionMigration->up();
check($reservations->find($firstId) === $transferBeforeRollback, 'Rollback and reapply preserve existing transfers');

$excursionId = (string) Str::uuid();
$supplierId = (string) Str::uuid();
$partner = $app->make(PartnerDirectory::class)->create(
    PartyKind::Supplier, null, new PartnerDetails('Synthetic reservation supplier', null, null, null), $repA,
);
$app->make(PartyStore::class)->save(RES_OPERATOR, new PartyProfile(PartyKind::Supplier, $supplierId, $partner->id, null, true, 1, null, ['excursion']));
$product = $app->make(Excursions::class)->applyExcursion(new ExcursionCommand(
    $excursionId, $excursionId, 0, new ExcursionInput(
        'Synthetic reservation excursion', null, true, 120, false, true, false, 2, 10, [3], [], [],
        [['id' => null, 'name' => 'Morning', 'departure_time' => '08:00', 'active' => true]], [$supplierId],
    ),
));
$shiftId = $product['shifts'][0]['id'];
$bookingId = (string) Str::uuid();
$excursionCommand = static function (int $revision, bool $hasSupplier, ?string $assignment, string $holder) use ($bookingId, $excursionId, $shiftId): ReservationCommand {
    return new ReservationCommand(
        $bookingId, $revision === 0 ? $bookingId : (string) Str::uuid(), $revision,
        new ReservationHeaderInput($holder, null, '8095550100', 2, 0, 0, [], null, null, null, 'office', null, null, null, false, null),
        [], new ExcursionReservationInput($excursionId, '2031-01-01', $shiftId, RES_LODGING, $assignment, $hasSupplier, null, null, null),
    );
};
$created = $reservations->apply($excursionCommand(0, true, $supplierId, 'Synthetic excursion holder'));
check($created['excursion']['supplier_id'] === $supplierId && $created['excursion']['pickup']['pending']
    && ! isset($created['routes']), 'Excursion stores supplier and pending pickup without creating routes');
$reservationAccess->showSuppliers = false;
fails(fn () => $reservations->apply($excursionCommand(1, true, null, 'Unauthorized supplier removal')), AccessDenied::class);
$updated = $reservations->apply($excursionCommand(1, false, null, 'Edited holder'));
$reservationBeforeRollback = $reservations->find($bookingId);
$storedExcursion = DB::table('apollo_reservation_excursions')->where('operator_id', RES_OPERATOR)->where('reservation_id', $bookingId);
$excursionBeforeRollback = (array) (clone $storedExcursion)->first();
foreach ([
    fn () => (clone $storedExcursion)->delete(),
    fn () => DB::statement('TRUNCATE TABLE apollo_reservation_excursions'),
] as $statement) {
    try {
        $statement();
        check(false, 'Excursion details must reject deletion and truncation');
    } catch (QueryException $error) {
        check($error->getCode() === '23514' && str_contains($error->getMessage(), 'Reservations and changes must be retained'),
            'Excursion details use the reservation retention trigger');
    }
}
try {
    $excursionMigration->down();
    check(false, 'Rollback must reject existing excursion reservations');
} catch (QueryException $error) {
    check($error->getCode() === 'P0001' && str_contains($error->getMessage(), 'Cannot downgrade reservations with excursion reservations'),
        'Rollback explains why excursion reservations prevent downgrade');
}
check((array) $storedExcursion->first() === $excursionBeforeRollback, 'Rejected rollback preserves stored excursion details');
check($reservations->find($bookingId) === $reservationBeforeRollback, 'Rejected rollback preserves reservation projection');
check(DB::getSchemaBuilder()->hasColumn('apollo_reservation_routes', 'reservation_type'), 'Rejected rollback preserves route schema');
foreach ([$updated, $reservations->find($bookingId), $reservations->list(['type' => 'excursion'], 1)['data'][0]] as $visible) {
    check(! array_key_exists('supplier_id', $visible['excursion']), 'Supplier withheld from unauthorized reservation responses');
}
$history = $reservations->history($bookingId, 1)['data'];
check(count($history) === 2 && ! array_key_exists('supplier_id', $history[0]['before']['excursion'])
    && ! array_key_exists('supplier_id', $history[0]['after']['excursion']), 'Supplier withheld from both history snapshots');
$reservationAccess->showSuppliers = true;
check($reservations->find($bookingId)['excursion']['supplier_id'] === $supplierId, 'Unrelated edit preserves hidden supplier');
$reservationAccess->operator = 'operator-res-other';
fails(fn () => $reservations->find($bookingId), ReservationNotFound::class);
fails(fn () => $reservations->history($bookingId, 1), ReservationNotFound::class);
fails(fn () => $reservations->apply($excursionCommand(2, false, null, 'Foreign edit')), ReservationNotFound::class);
check($reservations->list(['type' => 'excursion'], 1)['data'] === [], 'Excursion is absent in another operator');

$excursionRow = (array) DB::table('apollo_reservation_excursions')
    ->where('operator_id', RES_OPERATOR)->where('reservation_id', $bookingId)->first();
unset($excursionRow['reservation_type']);
foreach ([['operator_id' => 'operator-res-other'], ['reservation_id' => $firstId]] as $override) {
    try {
        DB::table('apollo_reservation_excursions')->insert([...$excursionRow, ...$override]);
        check(false, 'Excursion details require a matching excursion header in the same operator');
    } catch (QueryException $error) {
        check($error->getCode() === '23503', 'Discriminated operator-scoped foreign key');
    }
}

echo "Apollo reservations PostgreSQL constraints, sequences, concurrency and audit verified\n";
