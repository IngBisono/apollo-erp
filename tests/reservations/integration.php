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
use Apollo\Rates\Application\ExcursionRateCommand;
use Apollo\Rates\Application\ExcursionRates;
use Apollo\Rates\Application\TransferRateCommand;
use Apollo\Rates\Application\TransferRates;
use Apollo\Rates\Contracts\TransferRateOptions;
use Apollo\Rates\Contracts\TransferRateSearch;
use Apollo\Rates\Domain\ExcursionTerms;
use Apollo\Rates\Domain\TransferTerms;
use Apollo\Reservations\Application\ReservationCalendar;
use Apollo\Reservations\Application\ReservationCommand;
use Apollo\Reservations\Application\ReservationConflict;
use Apollo\Reservations\Application\ReservationFieldInvalid;
use Apollo\Reservations\Application\ReservationNotFound;
use Apollo\Reservations\Application\ReservationRestoreCommand;
use Apollo\Reservations\Application\Reservations;
use Apollo\Reservations\Application\ReservationStatusCommand;
use Apollo\Reservations\Application\VoucherIssueCommand;
use Apollo\Reservations\Application\VoucherIssueStore;
use Apollo\Reservations\Application\Vouchers;
use Apollo\Reservations\Application\VoucherSettings;
use Apollo\Reservations\Application\VoucherSettingsCommand;
use Apollo\Reservations\Contracts\OperationalRouteDirectory;
use Apollo\Reservations\Domain\CalendarRange;
use Apollo\Reservations\Domain\ExcursionReservationInput;
use Apollo\Reservations\Domain\RateChoice;
use Apollo\Reservations\Domain\ReservationClock;
use Apollo\Reservations\Domain\ReservationHeaderInput;
use Apollo\Reservations\Domain\ReservationRouteInput;
use Apollo\Reservations\Domain\ReservationSearch;
use Apollo\Reservations\Domain\ReservationStatus;
use Apollo\Reservations\Domain\ReservationText;
use Apollo\Reservations\Domain\SearchCriterion;
use Apollo\Reservations\Domain\VoucherBrand;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Database\QueryException;
use Illuminate\Database\RecordNotFoundException;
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

    public ?string $branch = null;

    /** @var list<string>|null */
    public ?array $capabilities = null;

    public function authorizeAny(array $capabilities): AuthorizedActor
    {
        if (! $this->showSuppliers && $capabilities === SupplierRead::CAPABILITIES) {
            throw new AccessDenied;
        }
        if ($this->capabilities !== null && array_intersect($capabilities, $this->capabilities) === []) {
            throw new AccessDenied;
        }

        return new AuthorizedActor(1, 'b518f09e-fe26-4bd0-90a9-be1262486314', $this->operator, $this->branch);
    }
};
$app->instance(OperatorAccess::class, $reservationAccess);
$reservationClock = new class implements ReservationClock
{
    public string $now = '2026-12-24T12:00:00-04:00';

    public function now(): DateTimeImmutable
    {
        return new DateTimeImmutable($this->now);
    }
};
$app->instance(ReservationClock::class, $reservationClock);
$reservations = $app->make(Reservations::class);
$vouchers = $app->make(Vouchers::class);
$voucherSettings = $app->make(VoucherSettings::class);

function reservationCommand(string $id, string $operation, int $expectedRevision, string $instant, RateChoice $choice, string $holder = 'Synthetic Holder', bool $reactivate = false): ReservationCommand
{
    $routeId = $expectedRevision === 0 ? null : DB::table('apollo_reservation_routes')
        ->where('operator_id', RES_OPERATOR)->where('reservation_id', $id)->where('position', 1)->value('id');

    return new ReservationCommand(
        $id,
        $operation,
        $expectedRevision,
        new ReservationHeaderInput($holder, null, null, 2, 0, 0, [], null, null, null, 'office', null, null, null, false, null),
        [new ReservationRouteInput(RES_AIRPORT, RES_LODGING, ReservationText::parseInstant($instant), 'private', null, $choice, $routeId)],
        reactivate: $reactivate,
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

if (($argv[1] ?? '') === 'suspend-contender') {
    $input = json_decode(file_get_contents('php://stdin'), true, flags: JSON_THROW_ON_ERROR);
    DB::select("SELECT set_config('application_name', ?, false)", [$input['connection']]);
    DB::statement("SET lock_timeout = '35s'");
    try {
        $reservations->changeStatus(new ReservationStatusCommand($input['target'], $input['operation'], 1, ReservationStatus::Suspended, null));
        check(false, 'Competing suspension with stale revision must fail');
    } catch (ReservationConflict $conflict) {
        echo json_encode(['error' => $conflict->errorCode], JSON_THROW_ON_ERROR);
    }
    exit;
}

/** Saves the settings printed now with another trade name. */
function voucherSettingsCommand(string $tradeName, int $expectedRevision, string $operation, ?string $logo = null, bool $removeLogo = false): VoucherSettingsCommand
{
    $brand = $GLOBALS['voucherSettings']->printed(RES_OPERATOR)['brand'];

    return new VoucherSettingsCommand($operation, $expectedRevision, new VoucherBrand([...$brand->company, 'trade_name' => $tradeName], $brand->instructions), $logo, $removeLogo);
}

if (($argv[1] ?? '') === 'settings-contender') {
    $input = json_decode(file_get_contents('php://stdin'), true, flags: JSON_THROW_ON_ERROR);
    DB::select("SELECT set_config('application_name', ?, false)", [$input['connection']]);
    DB::statement("SET lock_timeout = '35s'");
    try {
        $voucherSettings->save(voucherSettingsCommand('Marca Perdedora', $input['revision'], (string) Str::uuid()));
        check(false, 'Competing settings with stale revision must fail');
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
        'kind'                => null, 'lead_name' => null, 'adults' => null, 'children' => null, 'infants' => null, 'effective' => null,
        'flight_departure_at' => null,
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
    'before'      => json_encode($legacyBefore, JSON_THROW_ON_ERROR),
    'after'       => json_encode($legacyAfter, JSON_THROW_ON_ERROR),
    'occurred_at' => gmdate('c'),
]);
$legacyEvent = array_column($reservations->history($firstId, 1)['data'], null, 'operation_id')[$legacyOperationId];
foreach (['before' => $legacyBefore, 'after' => $legacyAfter] as $side => $snapshot) {
    $legacyRoute = $legacyEvent[$side]['routes'][0];
    check($legacyEvent[$side]['type'] === 'transfer' && $legacyRoute['kind'] === 'arrival' && ! array_key_exists('classification', $legacyRoute)
        && array_intersect_key($legacyRoute, $legacyCommand->routes[0]->overrides()) === $legacyCommand->routes[0]->overrides()
        && $legacyRoute['flight_departure_at'] === null
        && $legacyRoute['effective'] === ['lead_name' => $snapshot['holder_name'], 'adults' => 2, 'children' => 0, 'infants' => 0],
        'Legacy history projects the route using the header from its own revision');
}
$legacyReplay = $reservations->apply($legacyCommand);
check($legacyReplay['revision'] === 3 && $legacyReplay['routes'][0] === $legacyEvent['after']['routes'][0],
    'Replay accepts the stored pre-upgrade fingerprint with the existing route ID');

$excursionMigration = require $root.'/modules/Apollo/Reservations/database/migrations/2026_12_22_000001_support_excursion_reservations.php';
$lifecycleMigration = require $root.'/modules/Apollo/Reservations/database/migrations/2026_12_24_000001_add_reservation_lifecycle.php';

// Every module shares this database in CI. Rehearse rollbacks only with this suite's reservations,
// inside a transaction that is always rolled back, triggers and schema included.
$rehearseRollback = static function (callable $test): void {
    DB::beginTransaction();
    try {
        DB::statement('SET LOCAL session_replication_role = replica');
        foreach (['changes', 'excursions', 'routes', 'members'] as $table) {
            DB::table('apollo_reservation_'.$table)->where('operator_id', '<>', RES_OPERATOR)->delete();
        }
        DB::table('apollo_reservations')->where('operator_id', '<>', RES_OPERATOR)->delete();
        DB::statement('SET LOCAL session_replication_role = origin');
        $test();
    } finally {
        DB::rollBack();
    }
};
$multiRouteMigration = require $root.'/modules/Apollo/Reservations/database/migrations/2026_12_21_000002_support_multiple_transfer_routes.php';
$ownRoute = static fn (string $reservationId) => DB::table('apollo_reservation_routes')
    ->where('operator_id', RES_OPERATOR)->where('reservation_id', $reservationId);
$transfersBeforeRehearsal = [$reservations->find($firstId), $reservations->find($midnightPendingOp)];
$rehearseRollback(function () use ($lifecycleMigration, $excursionMigration, $multiRouteMigration, $ownRoute, $reservations, $firstId, $midnightPendingOp): void {
    $ownRoute($midnightPendingOp)->update(['kind' => 'local']);
    $before = [$reservations->find($firstId), $reservations->find($midnightPendingOp)];
    $lifecycleMigration->down();
    $excursionMigration->down();
    $multiRouteMigration->down();
    $schema = DB::getSchemaBuilder();
    check(! $schema->hasColumn('apollo_reservation_routes', 'kind') && ! $schema->hasColumn('apollo_reservation_routes', 'lead_name')
        && $ownRoute($firstId)->value('classification') === 'arrival' && $ownRoute($midnightPendingOp)->value('classification') === 'interhotel',
        'Multiple route rollback restores the previous classification');
    $multiRouteMigration->up();
    $excursionMigration->up();
    $lifecycleMigration->up();
    check([$reservations->find($firstId), $reservations->find($midnightPendingOp)] === $before, 'Multiple route rollback and reapply preserve transfers');
});
foreach ([
    'retired route'       => ['position' => null],
    'more than one route' => ['position' => 2],
    'lead override'       => ['lead_name' => 'Synthetic lead'],
    'passenger override'  => ['adults' => 1, 'children' => 0, 'infants' => 0],
] as $case => $incompatible) {
    $rehearseRollback(function () use ($lifecycleMigration, $excursionMigration, $multiRouteMigration, $ownRoute, $firstId, $case, $incompatible): void {
        $lifecycleMigration->down();
        $excursionMigration->down();
        $ownRoute($firstId)->update($incompatible);
        try {
            $multiRouteMigration->down();
            check(false, 'Multiple route rollback must reject: '.$case);
        } catch (QueryException $error) {
            check($error->getCode() === 'P0001' && str_contains($error->getMessage(), 'Cannot downgrade reservations with retired routes, multiple routes or overrides'),
                'Multiple route rollback explains its refusal: '.$case);
        }
    });
}
check([$reservations->find($firstId), $reservations->find($midnightPendingOp)] === $transfersBeforeRehearsal
    && DB::getSchemaBuilder()->hasColumn('apollo_reservations', 'status'), 'Rollback rehearsals leave data and schema untouched');

$transferBeforeRollback = $reservations->find($firstId);
$pricingMigration = require $root.'/modules/Apollo/Reservations/database/migrations/2026_12_26_000001_price_reservations_by_age_and_excursion.php';
$rehearseRollback(function () use ($pricingMigration, $ownRoute, $firstId): void {
    $ownRoute($firstId)->update([
        'zone_id'             => RES_ZONE,
        'rate_status'         => 'authorized',
        'rate_id'             => RES_RATE,
        'rate_revision'       => 1,
        'rate_amount'         => '9999999999.99',
        'rate_charge_unit'    => 'person',
        'rate_currency'       => 'USD',
        'rate_vehicle'        => 'Bus XL',
        'rate_max_passengers' => 6,
        'rate_child_amount'   => null,
        'rate_infant_amount'  => null,
        'total_amount'        => '10000000000000.00',
        'total_status'        => 'calculated',
    ]);
    try {
        $pricingMigration->down();
        check(false, 'Pricing rollback must refuse when a transfer total exceeds numeric(15,2)');
    } catch (QueryException $error) {
        check($error->getCode() === 'P0001' && str_contains($error->getMessage(), 'oversized transfer totals'),
            'Pricing rollback refuses oversized transfer totals cleanly');
    }
});
$pricingMigration->down();
check(! DB::getSchemaBuilder()->hasColumn('apollo_reservation_routes', 'rate_child_amount')
    && ! DB::getSchemaBuilder()->hasColumn('apollo_reservation_excursions', 'total_amount'), 'Pricing rollback without priced data removes its columns');
$excursionMigration->down();
check(! DB::getSchemaBuilder()->hasTable('apollo_reservation_excursions')
    && ! DB::getSchemaBuilder()->hasColumn('apollo_reservation_routes', 'reservation_type'), 'Rollback removes excursion schema');
$excursionMigration->up();
$pricingMigration->up();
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
        [], new ExcursionReservationInput($excursionId, '2031-01-01', $shiftId, RES_LODGING, $assignment, $hasSupplier, null, null, null, supplierReason: $assignment === null ? null : 'Servicio urgente'),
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

// Lifecycle: suspend, edit, reactivate and cancel.
$reservationAccess->operator = RES_OPERATOR;
$changeStatus = static fn (string $id, int $revision, ReservationStatus $target, ?string $reason = null, ?string $operation = null): array => $reservations->changeStatus(
    new ReservationStatusCommand($id, $operation ?? (string) Str::uuid(), $revision, $target, $reason),
);
$conflicts = static function (callable $work, string $code, string $message): void {
    try {
        $work();
    } catch (ReservationConflict $conflict) {
        check($conflict->errorCode === $code, $message.' (got '.$conflict->errorCode.')');

        return;
    }
    check(false, $message);
};
$book = static function (string $instant = '2031-01-10T10:00:00-04:00') use ($reservations): string {
    $id = (string) Str::uuid();
    $reservations->apply(reservationCommand($id, $id, 0, $instant, RateChoice::authorized(RES_RATE, 1)));

    return $id;
};
$reactivate = static fn (string $id, int $revision, string $instant, ?RateChoice $rate = null, ?string $operation = null): array => $reservations->apply(
    reservationCommand($id, $operation ?? (string) Str::uuid(), $revision, $instant, $rate ?? RateChoice::authorized(RES_RATE, 1), reactivate: true),
);

check($legacyEvent['before']['status'] === 'active' && $legacyEvent['after']['status'] === 'active' && $legacyEvent['after']['status_reason'] === null,
    'History recorded before the lifecycle reads as active');

$rehearseRollback(function () use ($lifecycleMigration, $reservations, $bookingId): void {
    $before = $reservations->find($bookingId);
    $lifecycleMigration->down();
    check(! DB::getSchemaBuilder()->hasColumn('apollo_reservations', 'status'), 'Lifecycle rollback removes the status');
    $lifecycleMigration->up();
    check($reservations->find($bookingId) === $before, 'Earlier reservations migrate as active');
});

$lifeId = $book();
$active = $reservations->find($lifeId);
$conflicts(fn () => $reactivate($lifeId, 1, '2031-01-11T10:00:00-04:00'), 'invalid_status_change', 'An active reservation cannot be reactivated');
$conflicts(fn () => $changeStatus($lifeId, 2, ReservationStatus::Suspended), 'conflict', 'Suspending requires the current revision');
foreach ([
    [['reservations.write', 'reservations.view'], fn () => $changeStatus($lifeId, 1, ReservationStatus::Suspended)],
    [['reservations.write', 'reservations.suspend'], fn () => $changeStatus($lifeId, 1, ReservationStatus::Cancelled, 'Motivo')],
    [['reservations.write', 'reservations.cancel'], fn () => $changeStatus($lifeId, 1, ReservationStatus::Suspended)],
] as [$capabilities, $forbidden]) {
    $reservationAccess->capabilities = $capabilities;
    fails($forbidden, AccessDenied::class);
}
$reservationAccess->capabilities = ['reservations.suspend'];
$suspendOperation = (string) Str::uuid();
$suspended = $changeStatus($lifeId, 1, ReservationStatus::Suspended, 'Vuelo cancelado', $suspendOperation);
$reservationAccess->capabilities = null;
check($suspended === [...$active, 'status' => 'suspended', 'status_reason' => 'Vuelo cancelado', 'revision' => 2]
    && $reservations->find($lifeId) === $suspended, 'Suspension changes only the status, reason and revision');
check($changeStatus($lifeId, 1, ReservationStatus::Suspended, 'Vuelo cancelado', $suspendOperation) == $suspended
    && count($reservations->history($lifeId, 1)['data']) === 2, 'Repeated suspension replays without another revision');
$conflicts(fn () => $changeStatus($lifeId, 1, ReservationStatus::Suspended, 'Otro motivo', $suspendOperation), 'conflict', 'A reused operation cannot change its intent');
$conflicts(fn () => $changeStatus($lifeId, 2, ReservationStatus::Suspended), 'invalid_status_change', 'A suspended reservation cannot be suspended again');
$suspensionEvent = $reservations->history($lifeId, 1)['data'][0];
check($suspensionEvent['before']['status'] === 'active' && $suspensionEvent['after']['status_reason'] === 'Vuelo cancelado', 'History records the status and reason');
$suspendedVoucher = $vouchers->preview($lifeId);
check($suspendedVoucher['status'] === 'suspended' && ! str_contains(json_encode($suspendedVoucher, JSON_THROW_ON_ERROR), 'Vuelo cancelado'), 'Voucher shows the status but never the reason');
check(array_column($reservations->list(['status' => 'suspended'], 1)['data'], 'id') === [$lifeId]
    && $reservations->list(['status' => 'cancelled'], 1)['data'] === [], 'List filters by status');

// Scope: another branch or operator cannot see or change it.
$reservationAccess->branch = 'branch-other';
foreach ([
    fn () => $changeStatus($lifeId, 2, ReservationStatus::Cancelled, 'Motivo'),
    fn () => $reactivate($lifeId, 2, '2031-01-11T10:00:00-04:00'),
    fn () => $changeStatus($lifeId, 1, ReservationStatus::Suspended, 'Vuelo cancelado', $suspendOperation),
] as $foreign) {
    fails($foreign, ReservationNotFound::class);
}
$reservationAccess->branch = null;
$reservationAccess->operator = 'operator-res-other';
fails(fn () => $changeStatus($lifeId, 2, ReservationStatus::Cancelled, 'Motivo'), ReservationNotFound::class);
fails(fn () => $reactivate($lifeId, 2, '2031-01-11T10:00:00-04:00'), ReservationNotFound::class);
$reservationAccess->operator = RES_OPERATOR;

// Reactivation needs both permissions, a reschedule and dates that are not past.
foreach ([['reservations.write'], ['reservations.suspend']] as $capabilities) {
    $reservationAccess->capabilities = $capabilities;
    fails(fn () => $reactivate($lifeId, 2, '2031-01-11T10:00:00-04:00'), AccessDenied::class);
}
$reservationAccess->capabilities = null;
$conflicts(fn () => $reactivate($lifeId, 2, '2031-01-10T14:00:00Z'), 'reschedule_required', 'Reactivation requires a different schedule');
$reservationClock->now = '2031-01-12T00:00:00-04:00';
$conflicts(fn () => $reactivate($lifeId, 2, '2031-01-12T03:59:59Z'), 'service_date_past', 'Reactivation rejects yesterday in Santo Domingo');
$conflicts(fn () => $reactivate($lifeId, 2, '2031-01-10T10:00:00-04:00'), 'reschedule_required', 'An unchanged past date still asks for a reschedule');
$conflicts(fn () => $reactivate($lifeId, 1, '2031-01-13T10:00:00-04:00'), 'conflict', 'Reactivation requires the current revision');

// Everything is validated as new, even selections an ordinary edit would keep.
DB::table('apollo_catalog_places')->where('operator_id', RES_OPERATOR)->where('id', RES_LODGING)->update(['active' => false]);
fails(fn () => $reactivate($lifeId, 2, '2031-01-12T10:00:00-04:00'), InvalidArgumentException::class);
$editedSuspended = $reservations->apply(reservationCommand($lifeId, (string) Str::uuid(), 2, '2031-01-13T10:00:00-04:00', RateChoice::authorized(RES_RATE, 1), 'Edited suspended'));
DB::table('apollo_catalog_places')->where('operator_id', RES_OPERATOR)->where('id', RES_LODGING)->update(['active' => true]);
check($editedSuspended['status'] === 'suspended' && $editedSuspended['status_reason'] === 'Vuelo cancelado' && $editedSuspended['revision'] === 3
    && $editedSuspended['routes'][0]['business_date'] === '2031-01-13', 'Editing keeps the reservation suspended');
$app->make(TransferRates::class)->apply(new TransferRateCommand(RES_RATE, (string) Str::uuid(), 1, new TransferTerms(
    RES_AIRPORT, RES_ZONE, 'private', 'SUV', 4, 'service', 'USD', '80.00', '2031-01-01', '2031-02-01', null, true,
)));
$conflicts(fn () => $reactivate($lifeId, 3, '2031-01-13T10:00:00-04:00', RateChoice::keep()), 'rate_changed', 'Reactivation cannot keep a rate that changed');
$conflicts(fn () => $reactivate($lifeId, 3, '2031-01-13T10:00:00-04:00', RateChoice::pending()), 'rate_available', 'Reactivation cannot skip an available rate');
check($reservations->find($lifeId) === $editedSuspended, 'Rejected reactivations change nothing');
$reactivateOperation = (string) Str::uuid();
$reactivated = $reactivate($lifeId, 3, '2031-01-13T10:00:00-04:00', RateChoice::authorized(RES_RATE, 2), $reactivateOperation);
check($reactivated['status'] === 'active' && $reactivated['status_reason'] === null && $reactivated['revision'] === 4
    && $reactivated['routes'][0]['total'] === '80.00', 'The date moved while suspended counts as the reschedule and the new rate applies');
check($reactivate($lifeId, 3, '2031-01-13T10:00:00-04:00', RateChoice::authorized(RES_RATE, 2), $reactivateOperation) == $reactivated,
    'Repeated reactivation replays');
$changeStatus($lifeId, 4, ReservationStatus::Suspended);
$conflicts(fn () => $reactivate($lifeId, 5, '2031-01-13T10:00:00-04:00', RateChoice::keep()), 'reschedule_required', 'Each suspension sets its own baseline');
$reservationClock->now = '2026-12-24T12:00:00-04:00';

// Cancellation is final from active and suspended.
$cancelled = $changeStatus($lifeId, 5, ReservationStatus::Cancelled, 'Solicitud del cliente');
$cancelActiveId = (string) Str::uuid();
$reservations->apply(reservationCommand($cancelActiveId, $cancelActiveId, 0, '2031-01-10T10:00:00-04:00', RateChoice::authorized(RES_RATE, 2)));
check($cancelled['status'] === 'cancelled' && $changeStatus($cancelActiveId, 1, ReservationStatus::Cancelled, 'Duplicada')['status_reason'] === 'Duplicada',
    'Active and suspended reservations can be cancelled');
foreach ([
    fn () => $changeStatus($lifeId, 6, ReservationStatus::Suspended),
    fn () => $changeStatus($lifeId, 6, ReservationStatus::Cancelled, 'Otra vez'),
    fn () => $reactivate($lifeId, 6, '2031-01-20T10:00:00-04:00'),
    fn () => $reservations->apply(reservationCommand($lifeId, (string) Str::uuid(), 6, '2031-01-13T10:00:00-04:00', RateChoice::keep())),
] as $final) {
    $conflicts($final, 'reservation_cancelled', 'A cancelled reservation admits no change');
}
$header = DB::table('apollo_reservations')->where('operator_id', RES_OPERATOR);
foreach ([
    fn () => (clone $header)->where('id', $lifeId)->update(['status' => 'active', 'status_reason' => null]),
    fn () => (clone $header)->where('id', $lifeId)->update(['holder_name' => 'Tampered']),
    fn () => (clone $header)->where('id', $firstId)->update(['status' => 'cancelled']),
    fn () => (clone $header)->where('id', $firstId)->update(['status' => 'cancelled', 'status_reason' => ' ']),
    fn () => (clone $header)->where('id', $firstId)->update(['status_reason' => 'Active with reason']),
    fn () => (clone $header)->where('id', $firstId)->update(['status' => 'paused']),
] as $statement) {
    try {
        $statement();
        check(false, 'Lifecycle constraints must hold in PostgreSQL');
    } catch (QueryException $error) {
        check($error->getCode() === '23514', 'Lifecycle SQL constraint');
    }
}
try {
    $lifecycleMigration->down();
    check(false, 'Rollback must reject lifecycle history');
} catch (QueryException $error) {
    check(str_contains($error->getMessage(), 'Cannot downgrade reservations with suspension or cancellation history'), 'Lifecycle rollback explains its refusal');
}

// A suspension and an edit of the same revision: whichever commits first wins.
$raceId = (string) Str::uuid();
$reservations->apply(reservationCommand($raceId, $raceId, 0, '2031-01-01T14:00:00-04:00', RateChoice::authorized(RES_RATE, 2)));
$otherRaceId = (string) Str::uuid();
$reservations->apply(reservationCommand($otherRaceId, $otherRaceId, 0, '2031-01-01T14:00:00-04:00', RateChoice::authorized(RES_RATE, 2)));
foreach ([
    ['edit-contender', $raceId, fn () => $changeStatus($raceId, 1, ReservationStatus::Suspended), 'suspended'],
    ['suspend-contender', $otherRaceId, fn () => $reservations->apply(reservationCommand($otherRaceId, (string) Str::uuid(), 1, '2031-01-01T14:00:00-04:00', RateChoice::keep(), 'Winner Edit')), 'active'],
] as [$contender, $target, $winner, $status]) {
    $raceConnection = 'apollo-res-status-'.Str::uuid();
    $raceOperation = (string) Str::uuid();
    $raceProcess = new Process([PHP_BINARY, __FILE__, $contender], input: json_encode(['target' => $target, 'operation' => $raceOperation, 'connection' => $raceConnection], JSON_THROW_ON_ERROR), timeout: 55);
    $raceResult = postgresContender($raceProcess, $raceConnection, $winner, 'transactionid');
    check(json_decode($raceResult, true, flags: JSON_THROW_ON_ERROR) === ['error' => 'conflict']
        && $reservations->find($target)['status'] === $status && $reservations->find($target)['revision'] === 2, 'Concurrent suspension and edit: '.$contender);
    check(DB::table('apollo_reservation_changes')->where('operation_id', $raceOperation)->doesntExist(), 'Losing lifecycle change leaves no audit event');
}

// Excursions follow the same lifecycle without inventing operational services.
$excursionReactivation = static fn (int $revision, string $date, bool $hasSupplier = false): ReservationCommand => new ReservationCommand(
    $bookingId, (string) Str::uuid(), $revision,
    new ReservationHeaderInput('Edited holder', null, '8095550100', 2, 0, 0, [], null, null, null, 'office', null, null, null, false, null),
    [], new ExcursionReservationInput($excursionId, $date, $shiftId, RES_LODGING, null, $hasSupplier, null, null, null), reactivate: true,
);
$excursionBeforeSuspension = $reservations->find($bookingId)['excursion'];
check($changeStatus($bookingId, 2, ReservationStatus::Suspended)['excursion'] === $excursionBeforeSuspension, 'Suspending an excursion keeps its details');
$conflicts(fn () => $reservations->apply($excursionReactivation(3, '2031-01-01')), 'reschedule_required', 'Excursion reactivation requires another date or shift');
$conflicts(fn () => $reservations->apply($excursionReactivation(3, '2031-01-09')), 'excursion_unavailable', 'Excursion reactivation checks availability');
$conflicts(fn () => $reservations->apply($excursionReactivation(3, '2026-12-23')), 'service_date_past', 'Excursion reactivation rejects past dates');
$supplierProfile = DB::table('apollo_parties_profiles')->where('operator_id', RES_OPERATOR)->where('id', $supplierId);
(clone $supplierProfile)->update(['active' => false]);
fails(fn () => $reservations->apply($excursionReactivation(3, '2031-01-08')), ReservationFieldInvalid::class);
(clone $supplierProfile)->update(['active' => true]);
$excursionReactivated = $reservations->apply($excursionReactivation(3, '2031-01-08'));
check($excursionReactivated['status'] === 'active' && $excursionReactivated['excursion']['service_date'] === '2031-01-08'
    && $excursionReactivated['excursion']['supplier_id'] === $supplierId, 'Excursion reactivates on a new date with its revalidated supplier');
check($changeStatus($bookingId, 4, ReservationStatus::Cancelled, 'Clima')['status'] === 'cancelled'
    && DB::table('apollo_operations_missions as m')
        ->join('apollo_operations_mission_services as ms', static fn ($j) => $j->on('ms.operator_id', '=', 'm.operator_id')->on('ms.mission_id', '=', 'm.id'))
        ->join('apollo_operations_services as s', static fn ($j) => $j->on('s.operator_id', '=', 'ms.operator_id')->on('s.id', '=', 'ms.service_id'))
        ->where('s.operator_id', RES_OPERATOR)->where('s.reservation_id', $bookingId)->value('m.closed_cause') === 'reservation_cancelled',
    'Cancelling an excursion closes its operational mission');

// Restore an earlier version as a new revision.
$restoreMigration = require $root.'/modules/Apollo/Reservations/database/migrations/2026_12_24_000002_add_reservation_restore_history.php';
$restore = static fn (string $id, int $expected, int $source, ?string $reason = null, ?string $operation = null): array => $reservations->restore(
    new ReservationRestoreCommand($id, $operation ?? (string) Str::uuid(), $expected, $source, $reason),
);
$rehearseRollback(function () use ($restoreMigration): void {
    $restoreMigration->down();
    check(! DB::getSchemaBuilder()->hasColumn('apollo_reservation_changes', 'restored_from_revision')
        && ! DB::getSchemaBuilder()->hasColumn('apollo_reservation_changes', 'reason'), 'Restore migration rollback removes columns cleanly before restore history exists');
    $restoreMigration->up();
});

// Legacy snapshot without type/status: old rate revision rejects with rate_changed, current rate restores cleanly.
$conflicts(fn () => $restore($firstId, 3, 2, 'Tasa vieja'), 'rate_changed', 'Restoring an older rate revision rejects with rate_changed');
$legacyCompatId = (string) Str::uuid();
$legacyCompatCmd = reservationCommand($legacyCompatId, $legacyCompatId, 0, '2031-01-10T10:00:00-04:00', RateChoice::authorized(RES_RATE, 2), 'Sin Tipo Ni Estado');
$legacyCompatCreated = $reservations->apply($legacyCompatCmd);
$legacyCompatCurrent = $reservations->apply(reservationCommand($legacyCompatId, (string) Str::uuid(), 1, '2031-01-11T10:00:00-04:00', RateChoice::authorized(RES_RATE, 2), 'Actual Con Tipo'));
$legacySeedOp = (string) Str::uuid();
$legacySeedBefore = $legacyCompatCurrent;
$legacySeedAfter = $legacyCompatCreated;
unset($legacySeedAfter['type'], $legacySeedAfter['status'], $legacySeedAfter['status_reason']);
$legacySeedAfter['revision'] = 3;
$legacySeedAfter['routes'][0] = [
    ...array_diff_key($legacySeedAfter['routes'][0], ['kind' => null, 'lead_name' => null, 'adults' => null, 'children' => null, 'infants' => null, 'effective' => null]),
    'classification' => 'arrival',
];
DB::table('apollo_reservations')->where('operator_id', RES_OPERATOR)->where('id', $legacyCompatId)->update(['revision' => 4, 'holder_name' => 'Actual Con Tipo 4']);
DB::table('apollo_reservation_changes')->insert([
    [
        'operator_id'         => RES_OPERATOR,
        'operation_id'        => $legacySeedOp,
        'entity_id'           => $legacyCompatId,
        'actor_user_id'       => 1,
        'actor_membership_id' => 'b518f09e-fe26-4bd0-90a9-be1262486314',
        'fingerprint'         => str_repeat('a', 64),
        'before'              => json_encode($legacySeedBefore, JSON_THROW_ON_ERROR),
        'after'               => json_encode($legacySeedAfter, JSON_THROW_ON_ERROR),
        'occurred_at'         => gmdate('c'),
    ],
    [
        'operator_id'         => RES_OPERATOR,
        'operation_id'        => (string) Str::uuid(),
        'entity_id'           => $legacyCompatId,
        'actor_user_id'       => 1,
        'actor_membership_id' => 'b518f09e-fe26-4bd0-90a9-be1262486314',
        'fingerprint'         => str_repeat('e', 64),
        'before'              => json_encode($legacySeedAfter, JSON_THROW_ON_ERROR),
        'after'               => json_encode([...$legacyCompatCurrent, 'revision' => 4, 'holder_name' => 'Actual Con Tipo 4'], JSON_THROW_ON_ERROR),
        'occurred_at'         => gmdate('c'),
    ],
]);
$restoredFromLegacyNoType = $restore($legacyCompatId, 4, 3, 'Desde snapshot sin type/status');
check($restoredFromLegacyNoType['revision'] === 5
    && $restoredFromLegacyNoType['type'] === 'transfer'
    && $restoredFromLegacyNoType['status'] === 'active'
    && $restoredFromLegacyNoType['holder_name'] === 'Sin Tipo Ni Estado'
    && $restoredFromLegacyNoType['routes'][0]['kind'] === 'arrival', 'Restoring a legacy snapshot without type/status normalizes cleanly');

// Multi-route transfer restore: retained route keeps ID, removed route returns as NEW without reopening withdrawn mission, idempotency, source checks, and scope.
$airport2 = (string) Str::uuid();
$lodging2 = (string) Str::uuid();
DB::table('apollo_catalog_places')->insert([
    ['operator_id' => RES_OPERATOR, 'id' => $airport2, 'name' => 'Second Airport', 'type' => 'airport', 'aliases' => '[]', 'active' => true, 'revision' => 1],
    ['operator_id' => RES_OPERATOR, 'id' => $lodging2, 'name' => 'Unzoned Hotel', 'type' => 'lodging', 'aliases' => '[]', 'active' => true, 'revision' => 1],
]);
$multiRestoreId = (string) Str::uuid();
$multiHeader = new ReservationHeaderInput('Multi Restore Holder', null, null, 2, 0, 0, ['Acompañante 1'], 'es', 'Nota pública', 'Nota interna', 'office', null, null, null, false, null);
$multiCreated = $reservations->apply(new ReservationCommand(
    $multiRestoreId,
    $multiRestoreId,
    0,
    $multiHeader,
    [
        new ReservationRouteInput(RES_AIRPORT, RES_LODGING, ReservationText::parseInstant('2031-01-10T10:00:00-04:00'), 'private', 'AA10', RateChoice::authorized(RES_RATE, 2)),
        new ReservationRouteInput($lodging2, RES_LODGING, ReservationText::parseInstant('2031-01-11T14:00:00-04:00'), 'private', null, RateChoice::pending(), null, 'Otro Encargado', 1, 0, 0),
    ],
));
$keptRouteId = $multiCreated['routes'][0]['id'];
$removedRouteId = $multiCreated['routes'][1]['id'];
$withdrawnMissionId = DB::table('apollo_operations_services as srv')
    ->join('apollo_operations_mission_services as ms', static fn ($j) => $j->on('ms.operator_id', '=', 'srv.operator_id')->on('ms.service_id', '=', 'srv.id'))
    ->where('srv.operator_id', RES_OPERATOR)->where('srv.route_id', $removedRouteId)->value('ms.mission_id');
// Edit to remove route 2 and change holder.
$multiEdited = $reservations->apply(new ReservationCommand(
    $multiRestoreId,
    (string) Str::uuid(),
    1,
    new ReservationHeaderInput('Multi Edited Holder', null, null, 2, 0, 0, [], 'en', null, null, 'office', null, null, null, false, null),
    [
        new ReservationRouteInput(RES_AIRPORT, RES_LODGING, ReservationText::parseInstant('2031-01-10T11:00:00-04:00'), 'private', 'AA20', RateChoice::keep(), $keptRouteId),
    ],
));
check(DB::table('apollo_operations_missions')->where('operator_id', RES_OPERATOR)->where('id', $withdrawnMissionId)->value('closed_cause') === 'route_removed',
    'Removed route mission is withdrawn');

// Negative permissions, scope and invalid source_revision checks.
foreach ([['reservations.view'], ['reservations.suspend'], ['reservations.cancel']] as $caps) {
    $reservationAccess->capabilities = $caps;
    fails(fn () => $restore($multiRestoreId, 2, 1), AccessDenied::class);
}
$reservationAccess->capabilities = null;
$reservationAccess->branch = 'branch-other';
fails(fn () => $restore($multiRestoreId, 2, 1), ReservationNotFound::class);
$reservationAccess->branch = null;
$reservationAccess->operator = 'operator-res-other';
fails(fn () => $restore($multiRestoreId, 2, 1), ReservationNotFound::class);
$reservationAccess->operator = RES_OPERATOR;
$conflicts(fn () => $restore($multiRestoreId, 2, 2), 'invalid_restore_source', 'source_revision equal to current is rejected');
$conflicts(fn () => $restore($multiRestoreId, 2, 99), 'invalid_restore_source', 'non-existent source_revision is rejected');
$conflicts(fn () => $restore($multiRestoreId, 1, 1), 'conflict', 'stale expected_revision is rejected');
$conflicts(fn () => $restore($lifeId, 6, 1), 'reservation_cancelled', 'cancelled reservation rejects restore');

// Service in progress blocks restore.
$keptMissionId = DB::table('apollo_operations_services as srv')
    ->join('apollo_operations_mission_services as ms', static fn ($j) => $j->on('ms.operator_id', '=', 'srv.operator_id')->on('ms.service_id', '=', 'srv.id'))
    ->where('srv.operator_id', RES_OPERATOR)->where('srv.route_id', $keptRouteId)->value('ms.mission_id');
DB::table('apollo_operations_missions')->where('operator_id', RES_OPERATOR)->where('id', $keptMissionId)->update([
    'planning_status'  => 'assigned',
    'assignment_kind'  => 'own',
    'driver_name'      => 'Conductor Test',
    'vehicle_label'    => 'Van Test',
    'execution_status' => 'in_progress',
]);
$conflicts(fn () => $restore($multiRestoreId, 2, 1), 'service_in_progress', 'In-progress operational service blocks restore');
DB::table('apollo_operations_missions')->where('operator_id', RES_OPERATOR)->where('id', $keptMissionId)->update([
    'planning_status'  => 'unassigned',
    'assignment_kind'  => null,
    'driver_name'      => null,
    'vehicle_label'    => null,
    'execution_status' => 'pending',
]);

// Inactive place or rate_available blocks restore without saving.
DB::table('apollo_catalog_places')->where('operator_id', RES_OPERATOR)->where('id', $lodging2)->update(['active' => false]);
fails(fn () => $restore($multiRestoreId, 2, 1), InvalidArgumentException::class);
DB::table('apollo_catalog_places')->where('operator_id', RES_OPERATOR)->where('id', $lodging2)->update(['active' => true]);
check($reservations->find($multiRestoreId)['revision'] === 2, 'Failed restore saves nothing');

// Successful restore with reason + idempotent replay + conflict on altered operation_id.
$restoreOp = (string) Str::uuid();
$restoredMulti = $restore($multiRestoreId, 2, 1, 'Volver al itinerario completo', $restoreOp);
check($restoredMulti['revision'] === 3
    && $restoredMulti['holder_name'] === 'Multi Restore Holder'
    && count($restoredMulti['routes']) === 2
    && $restoredMulti['routes'][0]['id'] === $keptRouteId
    && $restoredMulti['routes'][1]['id'] !== $removedRouteId
    && $restoredMulti['routes'][1]['lead_name'] === 'Otro Encargado', 'Retained route keeps ID while removed route returns with a new ID');
check(DB::table('apollo_operations_missions')->where('operator_id', RES_OPERATOR)->where('id', $withdrawnMissionId)->value('closed') === true,
    'Previously withdrawn mission is never reopened on restore');
$newMissionForRoute2 = DB::table('apollo_operations_services as srv')
    ->join('apollo_operations_mission_services as ms', static fn ($j) => $j->on('ms.operator_id', '=', 'srv.operator_id')->on('ms.service_id', '=', 'srv.id'))
    ->where('srv.operator_id', RES_OPERATOR)->where('srv.route_id', $restoredMulti['routes'][1]['id'])->value('ms.mission_id');
check($newMissionForRoute2 !== null && $newMissionForRoute2 !== $withdrawnMissionId
    && DB::table('apollo_operations_missions')->where('operator_id', RES_OPERATOR)->where('id', $newMissionForRoute2)->value('closed') === false,
    'Restored removed route creates a brand new active mission');
$restoreEvent = $reservations->history($multiRestoreId, 1)['data'][0];
check($restoreEvent['restored_from_revision'] === 1 && $restoreEvent['reason'] === 'Volver al itinerario completo',
    'History records source revision and internal restore reason');
check(! str_contains(json_encode($vouchers->preview($multiRestoreId), JSON_THROW_ON_ERROR), 'Volver al itinerario completo'),
    'Voucher never exposes restore reason');
check($restore($multiRestoreId, 2, 1, 'Volver al itinerario completo', $restoreOp) == $restoredMulti
    && count($reservations->history($multiRestoreId, 1)['data']) === 3, 'Repeated restore replays idempotently');
$conflicts(fn () => $restore($multiRestoreId, 2, 1, 'Otro motivo', $restoreOp), 'conflict', 'Reused operation_id with different reason fails');
$conflicts(fn () => $reservations->apply(new ReservationCommand($multiRestoreId, $restoreOp, 2, $multiHeader, [
    new ReservationRouteInput(RES_AIRPORT, RES_LODGING, ReservationText::parseInstant('2031-01-10T10:00:00-04:00'), 'private', 'AA10', RateChoice::keep(), $keptRouteId),
])), 'conflict', 'Edit cannot replay a restore operation_id');

// Flight departure: only on departures, never before the pickup, kept by replay, history and restore.
$flightMigration = require $root.'/modules/Apollo/Reservations/database/migrations/2026_12_30_000001_add_flight_departure_to_routes.php';
$flightMigration->down();
check(! DB::getSchemaBuilder()->hasColumn('apollo_reservation_routes', 'flight_departure_at'), 'Flight departure rollback removes an unused column');
$flightMigration->up();
$flightId = (string) Str::uuid();
$flightRoute = static fn (?string $departure, ?string $routeId = null, bool $sent = true, string $pickup = '2031-01-12T09:00:00-04:00', string $origin = RES_LODGING, string $destination = RES_AIRPORT): ReservationRouteInput => new ReservationRouteInput(
    $origin, $destination, ReservationText::parseInstant($pickup), 'private', 'AA20',
    $routeId === null ? RateChoice::pending() : RateChoice::keep(), $routeId,
    flightDepartureAt: $departure === null ? null : ReservationText::parseInstant($departure), hasFlightDeparture: $sent,
);
$saveFlight = static fn (int $revision, ReservationRouteInput $route, ?string $operation = null): array => $reservations->apply(new ReservationCommand(
    $flightId, $operation ?? ($revision === 0 ? $flightId : (string) Str::uuid()), $revision, $multiHeader, [$route],
));
fails(fn () => $saveFlight(0, $flightRoute('2031-01-12T13:00:00-04:00', origin: $lodging2, destination: RES_LODGING)), InvalidArgumentException::class);
$withFlight = $saveFlight(0, $flightRoute('2031-01-12T17:00:00Z'));
$flightRouteId = $withFlight['routes'][0]['id'];
check($withFlight['routes'][0]['flight_departure_at'] === '2031-01-12T13:00:00-04:00', 'Flight departure is stored in business time');
check($saveFlight(0, $flightRoute('2031-01-12T13:00:00-04:00')) == $withFlight, 'Flight departure replays idempotently');
$conflicts(fn () => $saveFlight(0, $flightRoute('2031-01-12T13:30:00-04:00')), 'conflict', 'Another flight departure is another intent');
fails(fn () => $saveFlight(1, $flightRoute(null, $flightRouteId, false)), InvalidArgumentException::class);
$withoutFlight = $saveFlight(1, $flightRoute(null, $flightRouteId));
check($withoutFlight['routes'][0]['flight_departure_at'] === null
    && $withoutFlight['routes'][0]['rate_status'] === $withFlight['routes'][0]['rate_status'], 'Removing the flight departure keeps the rate');
check($saveFlight(2, $flightRoute(null, $flightRouteId, false))['revision'] === 3, 'A client without the field can edit a route that has none');
$flightEvent = $reservations->history($flightId, 1)['data'][1];
check($flightEvent['before']['routes'][0]['flight_departure_at'] === '2031-01-12T13:00:00-04:00'
    && $flightEvent['after']['routes'][0]['flight_departure_at'] === null, 'History records the flight departure');
check($restore($flightId, 3, 1)['routes'][0]['flight_departure_at'] === '2031-01-12T13:00:00-04:00', 'Restore brings the flight departure back');
foreach (["flight_departure_at = scheduled_at - interval '1 minute'", "kind = 'local'"] as $assignment) {
    DB::beginTransaction();
    try {
        DB::update("UPDATE apollo_reservation_routes SET {$assignment} WHERE operator_id = ? AND id = ?", [RES_OPERATOR, $flightRouteId]);
        check(false, 'PostgreSQL must reject an incoherent flight departure');
    } catch (QueryException $error) {
        check($error->getCode() === '23514', 'Flight departure constraint');
    } finally {
        DB::rollBack();
    }
}
try {
    $flightMigration->down();
    check(false, 'Flight departure rollback must refuse once one exists');
} catch (QueryException $error) {
    check(str_contains($error->getMessage(), 'Cannot downgrade reservations with flight departure times'), 'Flight departure rollback explains its refusal');
}

// Suspended reservation stays suspended on restore and does not touch Operations.
$suspendedMulti = $changeStatus($multiRestoreId, 3, ReservationStatus::Suspended, 'Esperando confirmación');
$restoredWhileSuspended = $restore($multiRestoreId, 4, 2, 'Recuperar datos mientras sigue suspendida');
check($restoredWhileSuspended['status'] === 'suspended'
    && $restoredWhileSuspended['status_reason'] === 'Esperando confirmación'
    && $restoredWhileSuspended['holder_name'] === 'Multi Edited Holder'
    && $restoredWhileSuspended['revision'] === 5, 'Suspended reservation remains suspended on restore');

// Excursion restore + validation of unavailable excursion / shift / lodging / supplier.
$exRestoreId = (string) Str::uuid();
$exCreated = $reservations->apply(new ReservationCommand(
    $exRestoreId, $exRestoreId, 0,
    new ReservationHeaderInput('Excursion Original', null, '8095550111', 2, 0, 0, [], null, null, null, 'office', null, null, null, false, null),
    [], new ExcursionReservationInput($excursionId, '2031-01-01', $shiftId, RES_LODGING, $supplierId, true, '07:15', null, 'Detalles v1', supplierReason: 'Servicio urgente'),
));
$reservations->apply(new ReservationCommand(
    $exRestoreId, (string) Str::uuid(), 1,
    new ReservationHeaderInput('Excursion Cambiada', null, '8095550111', 2, 0, 0, [], null, null, null, 'office', null, null, null, false, null),
    [], new ExcursionReservationInput($excursionId, '2031-01-08', $shiftId, RES_LODGING, null, true, null, 'Lobby cambiado', 'Detalles v2'),
));
DB::table('apollo_excursions')->where('operator_id', RES_OPERATOR)->where('id', $excursionId)->update(['active' => false]);
$conflicts(fn () => $restore($exRestoreId, 2, 1), 'excursion_unavailable', 'Inactive excursion blocks excursion restore');
DB::table('apollo_excursions')->where('operator_id', RES_OPERATOR)->where('id', $excursionId)->update(['active' => true]);
DB::table('apollo_parties_profiles')->where('operator_id', RES_OPERATOR)->where('id', $supplierId)->update(['active' => false]);
try {
    $restore($exRestoreId, 2, 1);
    check(false, 'Inactive supplier must block excursion restore');
} catch (ReservationFieldInvalid $err) {
    check($err->field === 'excursion.supplier_id', 'Excursion restore reports invalid supplier field');
}
DB::table('apollo_parties_profiles')->where('operator_id', RES_OPERATOR)->where('id', $supplierId)->update(['active' => true]);
$exRestored = $restore($exRestoreId, 2, 1, 'Restaurar excursión v1');
check($exRestored['revision'] === 3
    && $exRestored['holder_name'] === 'Excursion Original'
    && $exRestored['excursion']['supplier_id'] === $supplierId
    && $exRestored['excursion']['pickup']['time'] === '07:15'
    && $exRestored['excursion']['pickup']['time_overridden'] === true
    && $exRestored['excursion']['details'] === 'Detalles v1', 'Excursion restore restores supplier, pickup overrides and details');

// DB constraint checks on apollo_reservation_changes & migration down refusal.
foreach ([
    fn () => DB::table('apollo_reservation_changes')->insert([
        'operator_id'            => RES_OPERATOR, 'operation_id' => (string) Str::uuid(), 'entity_id' => $exRestoreId,
        'actor_user_id'          => 1, 'actor_membership_id' => 'b518f09e-fe26-4bd0-90a9-be1262486314',
        'fingerprint'            => str_repeat('b', 64), 'before' => json_encode($exRestored, JSON_THROW_ON_ERROR),
        'after'                  => json_encode([...$exRestored, 'revision' => 4], JSON_THROW_ON_ERROR),
        'restored_from_revision' => 4, 'reason' => null, 'occurred_at' => gmdate('c'),
    ]),
    fn () => DB::table('apollo_reservation_changes')->insert([
        'operator_id'            => RES_OPERATOR, 'operation_id' => (string) Str::uuid(), 'entity_id' => $exRestoreId,
        'actor_user_id'          => 1, 'actor_membership_id' => 'b518f09e-fe26-4bd0-90a9-be1262486314',
        'fingerprint'            => str_repeat('c', 64), 'before' => json_encode($exRestored, JSON_THROW_ON_ERROR),
        'after'                  => json_encode([...$exRestored, 'revision' => 5], JSON_THROW_ON_ERROR),
        'restored_from_revision' => null, 'reason' => 'Sin revisión origen', 'occurred_at' => gmdate('c'),
    ]),
    fn () => DB::table('apollo_reservation_changes')->insert([
        'operator_id'            => RES_OPERATOR, 'operation_id' => (string) Str::uuid(), 'entity_id' => $exRestoreId,
        'actor_user_id'          => 1, 'actor_membership_id' => 'b518f09e-fe26-4bd0-90a9-be1262486314',
        'fingerprint'            => str_repeat('d', 64), 'before' => json_encode($exRestored, JSON_THROW_ON_ERROR),
        'after'                  => json_encode([...$exRestored, 'revision' => 6], JSON_THROW_ON_ERROR),
        'restored_from_revision' => 1, 'reason' => '   ', 'occurred_at' => gmdate('c'),
    ]),
] as $badChange) {
    try {
        $badChange();
        check(false, 'Restore change constraints must hold in PostgreSQL');
    } catch (QueryException $error) {
        check($error->getCode() === '23514', 'Restore history SQL constraint');
    }
}
try {
    $restoreMigration->down();
    check(false, 'Restore migration rollback must refuse once restore history exists');
} catch (QueryException $error) {
    check(str_contains($error->getMessage(), 'Cannot downgrade reservations with version restoration history'), 'Restore migration rollback explains refusal');
}

// Calendar: one entry per service on its Santo Domingo date.
$calendar = $app->make(ReservationCalendar::class);
$reservationAccess->capabilities = null;
$month = static fn (string $from = '2031-03-01', string $to = '2031-03-31'): array => array_column($calendar->summary(new CalendarRange($from, $to))['data'], null, 'date');
$counts = static function (string $date) use ($month): array {
    $day = $month()[$date];

    return [$day['transfers'], $day['excursions'], $day['suspended']];
};
$dayOf = static fn (string $date, bool $cancelled = false, int $page = 1): array => $calendar->day($date, $cancelled, $page)['data'];
/** @param list<array{0: ?string, 1: string, 2?: ?string, 3?: string, 4?: string}> $legs route ID, instant, lead name, origin and destination */
$transfer = static function (string $id, int $revision, array $legs, bool $reactivate = false, array $header = []) use ($reservations): array {
    $header += ['holder' => 'Calendar Holder', 'source' => 'office', 'agency' => null, 'contact' => null, 'reference' => null, 'representative' => null];

    return $reservations->apply(new ReservationCommand(
        $id, $revision === 0 ? $id : (string) Str::uuid(), $revision,
        new ReservationHeaderInput($header['holder'], null, null, 2, 0, 0, [], null, null, null, $header['source'],
            $header['agency'], $header['contact'], $header['reference'], $header['reference'] !== null, $header['representative']),
        array_map(static fn (array $leg): ReservationRouteInput => new ReservationRouteInput(
            $leg[3] ?? RES_AIRPORT, $leg[4] ?? RES_LODGING, ReservationText::parseInstant($leg[1]), 'private', null, RateChoice::pending(), $leg[0], $leg[2] ?? null,
        ), $legs),
        reactivate: $reactivate,
    ));
};

$multiDate = $transfer((string) Str::uuid(), 0, [
    [null, '2031-03-02T03:59:59Z', 'Route lead'], [null, '2031-03-02T04:00:00Z'], [null, '2031-03-02T15:00:00Z'], [null, '2031-03-04T15:00:00Z'],
]);
check($counts('2031-03-01') === [1, 0, 0] && $counts('2031-03-02') === [2, 0, 0] && $counts('2031-03-03') === [0, 0, 0] && $counts('2031-03-04') === [1, 0, 0],
    'A multi-date transfer counts each route on its own date, split at the Santo Domingo midnight');
check(count($month()) === 31, 'The summary returns every day of the range');
check($dayOf('2031-03-01') === [[
    'reservation_id'   => $multiDate['id'], 'code' => $multiDate['code'], 'type' => 'transfer', 'status' => 'active',
    'holder_name'      => 'Calendar Holder', 'time' => '23:59', 'rate_status' => 'pending', 'route_id' => $multiDate['routes'][0]['id'],
    'lead_name'        => 'Route lead', 'kind' => 'arrival', 'mode' => 'private', 'origin_name' => 'Synthetic Airport',
    'destination_name' => 'Synthetic Lodging', 'operational' => ['mission' => 'open', 'planning_status' => 'unassigned', 'execution_status' => 'pending'],
]], 'A transfer entry shows its route and operational state');
check(array_column($dayOf('2031-03-02'), 'time') === ['00:00', '11:00'] && $dayOf('2031-03-02')[0]['lead_name'] === null, 'Day entries are ordered by time');

// Retired routes leave the calendar.
[$routeA, $routeB] = array_column($multiDate['routes'], 'id');
$multiDate = $transfer($multiDate['id'], 1, [[$routeA, '2031-03-02T03:59:59Z', 'Route lead'], [$routeB, '2031-03-02T04:00:00Z']]);
check($counts('2031-03-02') === [1, 0, 0] && $counts('2031-03-04') === [0, 0, 0], 'Routes removed from the reservation disappear');

// A route without a mission is explicit.
DB::beginTransaction();
DB::statement('SET LOCAL session_replication_role = replica');
DB::table('apollo_operations_services')->where('operator_id', RES_OPERATOR)->where('route_id', $routeA)->delete();
check($dayOf('2031-03-01')[0]['operational'] === ['mission' => 'none', 'planning_status' => null, 'execution_status' => null], 'A service without a mission is not given a state');
DB::rollBack();

// Suspended: stays where it was even after edits, apart from the active counts.
$changeStatus($multiDate['id'], 2, ReservationStatus::Suspended);
$transfer($multiDate['id'], 3, [[$routeB, '2031-03-20T12:00:00-04:00', null, RES_LODGING, RES_AIRPORT]], header: ['holder' => 'Corrected Holder']);
check($counts('2031-03-01') === [0, 0, 1] && $counts('2031-03-02') === [0, 0, 1] && $counts('2031-03-20') === [0, 0, 0], 'A suspended reservation keeps its suspension date when edited');
$suspendedEntry = $dayOf('2031-03-02')[0];
check($suspendedEntry['status'] === 'suspended' && $suspendedEntry['time'] === '00:00' && $suspendedEntry['kind'] === 'arrival'
    && $suspendedEntry['origin_name'] === 'Synthetic Airport' && $suspendedEntry['holder_name'] === 'Corrected Holder'
    && $suspendedEntry['operational']['mission'] === 'withdrawn' && $dayOf('2031-03-20') === [], 'The suspended entry shows the suspended service and the current holder');
check($dayOf('2031-03-01')[0]['lead_name'] === 'Route lead' && $dayOf('2031-03-01')[0]['rate_status'] === 'pending', 'A route removed while suspended stays on its suspension date');

// Reactivated: moves to the new date. A second suspension uses the new schedule.
$transfer($multiDate['id'], 4, [[$routeB, '2031-03-21T12:00:00-04:00']], true);
check($counts('2031-03-01') === [0, 0, 0] && $counts('2031-03-02') === [0, 0, 0] && $counts('2031-03-21') === [1, 0, 0]
    && $dayOf('2031-03-21')[0]['operational']['mission'] === 'open', 'A reactivated reservation moves to its new date');
$changeStatus($multiDate['id'], 5, ReservationStatus::Suspended);
$transfer($multiDate['id'], 6, [[$routeB, '2031-03-22T12:00:00-04:00']]);
check($counts('2031-03-21') === [0, 0, 1] && $counts('2031-03-02') === [0, 0, 0], 'Each suspension keeps its own date');

// Cancelled: hidden unless requested, never counted. From suspended it stays where it was shown.
$changeStatus($multiDate['id'], 7, ReservationStatus::Cancelled, 'PRIVATE CANCEL REASON');
$directCancel = $transfer((string) Str::uuid(), 0, [[null, '2031-03-21T08:00:00-04:00']]);
$changeStatus($directCancel['id'], 1, ReservationStatus::Cancelled, 'PRIVATE CANCEL REASON');
$withCancelled = $dayOf('2031-03-21', true);
check($counts('2031-03-21') === [0, 0, 0] && $dayOf('2031-03-21') === [] && $dayOf('2031-03-22', true) === []
    && array_column($withCancelled, 'reservation_id') === [$directCancel['id'], $multiDate['id']]
    && array_unique(array_column($withCancelled, 'status')) === ['cancelled']
    && ! str_contains(json_encode($withCancelled, JSON_THROW_ON_ERROR), 'PRIVATE'), 'Cancelled services appear only on request, without the reason');

// Excursions.
$excursionBooking = (string) Str::uuid();
$excursionOn = static fn (int $revision, string $date, bool $reactivate = false): array => $reservations->apply(new ReservationCommand(
    $excursionBooking, $revision === 0 ? $excursionBooking : (string) Str::uuid(), $revision,
    new ReservationHeaderInput('Excursion Holder', null, '8095550100', 2, 0, 0, [], null, null, null, 'office', null, null, null, false, null),
    [], new ExcursionReservationInput($excursionId, $date, $shiftId, null, $supplierId, true, '07:20', null, 'PRIVATE DETAILS', supplierReason: 'Servicio urgente'), reactivate: $reactivate,
));
$excursionOn(0, '2031-03-05');
check($counts('2031-03-05') === [0, 1, 0] && $dayOf('2031-03-05') === [[
    'reservation_id' => $excursionBooking, 'code' => $reservations->find($excursionBooking)['code'], 'type' => 'excursion', 'status' => 'active',
    'holder_name'    => 'Excursion Holder', 'time' => '08:00', 'rate_status' => 'pending', 'excursion_name' => 'Synthetic reservation excursion',
    'shift_name'     => 'Morning', 'pickup' => ['time' => '07:20', 'location' => null, 'pending' => true],
    'operational'    => ['mission' => 'open', 'planning_status' => 'assigned', 'execution_status' => 'pending'],
]], 'An excursion entry shows its shift, pickup and operational state without exposing supplier');
DB::beginTransaction();
DB::statement('SET LOCAL session_replication_role = replica');
DB::table('apollo_operations_services')->where('operator_id', RES_OPERATOR)->where('reservation_id', $excursionBooking)->delete();
check($dayOf('2031-03-05')[0]['operational'] === ['mission' => 'none', 'planning_status' => null, 'execution_status' => null],
    'An excursion without a mission is not given an operational state');
DB::rollBack();
$changeStatus($excursionBooking, 1, ReservationStatus::Suspended);
$excursionOn(2, '2031-03-12');
check($counts('2031-03-05') === [0, 0, 1] && $counts('2031-03-12') === [0, 0, 0]
    && $dayOf('2031-03-05')[0]['pickup']['time'] === '07:20'
    && $dayOf('2031-03-05')[0]['operational'] === ['mission' => 'withdrawn', 'planning_status' => 'assigned', 'execution_status' => 'pending'],
    'A suspended excursion keeps its date and withdrawn operational state');
$excursionOn(3, '2031-03-19', true);
check($counts('2031-03-05') === [0, 0, 0] && $counts('2031-03-19') === [0, 1, 0]
    && $dayOf('2031-03-19')[0]['operational'] === ['mission' => 'open', 'planning_status' => 'assigned', 'execution_status' => 'pending'],
    'A reactivated excursion moves with an open operational state');

// Pagination and scope.
for ($i = 0; $i < 26; $i++) {
    $transfer((string) Str::uuid(), 0, [[null, '2031-03-25T10:00:00-04:00']]);
}
$firstPage = $calendar->day('2031-03-25', false, 1);
$secondPage = $calendar->day('2031-03-25', false, 2);
$pagedCodes = array_column([...$firstPage['data'], ...$secondPage['data']], 'code');
$sortedCodes = $pagedCodes;
sort($sortedCodes);
check(count($firstPage['data']) === 25 && $firstPage['has_more'] && count($secondPage['data']) === 1 && ! $secondPage['has_more']
    && $pagedCodes === $sortedCodes && count(array_unique($pagedCodes)) === 26 && $counts('2031-03-25') === [26, 0, 0], 'A busy day is paginated in a stable order');
$reservationAccess->branch = 'branch-other';
check($counts('2031-03-25') === [0, 0, 0] && $dayOf('2031-03-25') === [] && $dayOf('2031-03-21', true) === [], 'Another branch sees nothing');
$branchTransfer = $transfer((string) Str::uuid(), 0, [[null, '2031-03-25T09:00:00-04:00']]);
check(array_column($dayOf('2031-03-25'), 'reservation_id') === [$branchTransfer['id']], 'A branch sees its own services');
$changeStatus($branchTransfer['id'], 1, ReservationStatus::Suspended);
check($counts('2031-03-25') === [0, 0, 1], 'A branch sees its own suspended services');
$reservationAccess->branch = null;
check($counts('2031-03-25') === [26, 0, 1], 'Without a branch every service is visible');
$reservationAccess->operator = 'operator-res-other';
check($counts('2031-03-25') === [0, 0, 0] && $dayOf('2031-03-25', true) === [], 'Another operator sees nothing');
$reservationAccess->operator = RES_OPERATOR;
$reservationAccess->capabilities = ['reservations.write'];
fails(fn () => $counts('2031-03-25'), AccessDenied::class);
fails(fn () => $dayOf('2031-03-25'), AccessDenied::class);
fails(fn () => $reservations->list([], 1, new ReservationSearch(SearchCriterion::Holder, 'calendar')), AccessDenied::class);
$reservationAccess->capabilities = null;

// Search: every criterion, ignoring case and accents, with literal wildcards.
$partners = $app->make(PartnerDirectory::class);
$partyStore = $app->make(PartyStore::class);
$agencyIds = $contactIds = [];
foreach (['Viajes Ámbar' => 'Íngrid Núñez', 'Turismo 100%_Sol' => 'Pedro Sosa'] as $agencyName => $contactName) {
    $agencyPartner = $partners->create(PartyKind::Agency, null, new PartnerDetails($agencyName, null, null, null), $repA);
    $contactPartner = $partners->create(PartyKind::Contact, $agencyPartner->id, new PartnerDetails($contactName, null, null, null), $repA);
    $partyStore->save(RES_OPERATOR, new PartyProfile(PartyKind::Agency, $agencyIds[] = (string) Str::uuid(), $agencyPartner->id, null, true, 1, 'optional', []));
    $partyStore->save(RES_OPERATOR, new PartyProfile(PartyKind::Contact, $contactIds[] = (string) Str::uuid(), $contactPartner->id, end($agencyIds), true, 1, null, []));
}
$cove = (string) Str::uuid();
$pier = (string) Str::uuid();
DB::table('apollo_catalog_places')->insert([
    ['operator_id' => RES_OPERATOR, 'id' => $cove, 'name' => 'Bahía Ñandú', 'type' => 'point_of_interest', 'aliases' => '["Caleta Vieja"]', 'active' => true, 'revision' => 1],
    ['operator_id' => RES_OPERATOR, 'id' => $pier, 'name' => 'Muelle Este', 'type' => 'seaport', 'aliases' => '[]', 'active' => true, 'revision' => 1],
]);
$amber = $transfer((string) Str::uuid(), 0, [
    [null, '2031-04-01T10:00:00-04:00', null, $cove, $pier], [null, '2031-04-02T10:00:00-04:00', null, RES_AIRPORT, $cove],
], header: ['holder' => 'María  Peña', 'source' => 'agency', 'agency' => $agencyIds[0], 'contact' => $contactIds[0], 'reference' => 'TKT-Ñ/77_a']);
$percent = $transfer((string) Str::uuid(), 0, [[null, '2031-04-03T10:00:00-04:00', null, $pier, $cove]],
    header: ['holder' => 'Ana 50% Off', 'source' => 'agency', 'agency' => $agencyIds[1], 'contact' => $contactIds[1], 'reference' => 'TKT-77Xa']);
$represented = $transfer((string) Str::uuid(), 0, [[null, '2031-04-04T10:00:00-04:00']],
    header: ['holder' => 'Luis Rey', 'source' => 'representative', 'representative' => $repB]);
$search = static fn (SearchCriterion $by, string $text, ?string $destination = null, array $filters = []): array => array_column(
    $reservations->list($filters + ['date_from' => '2031-04-01'], 1, new ReservationSearch($by, $text, $destination))['data'], 'id');
foreach ([
    [SearchCriterion::Code, strtolower($amber['code']), null, [$amber]],
    [SearchCriterion::Code, substr($amber['code'], -3), null, [$amber]],
    [SearchCriterion::Holder, 'MARIA peña', null, [$amber]],
    [SearchCriterion::Holder, '0%', null, [$percent]],
    [SearchCriterion::Holder, '%%', null, []],
    [SearchCriterion::Holder, 'a_a', null, []],
    [SearchCriterion::Origin, 'bahia nandu', null, [$amber]],
    [SearchCriterion::Origin, 'caleta', null, [$amber]],
    [SearchCriterion::Destination, 'ÑANDU', null, [$amber, $percent]],
    [SearchCriterion::OriginDestination, 'muelle', 'bahía', [$percent]],
    // Both places are in the reservation, but in different routes.
    [SearchCriterion::OriginDestination, 'synthetic airport', 'muelle', []],
    [SearchCriterion::Agency, 'ambar', null, [$amber]],
    [SearchCriterion::Agency, '%_s', null, [$percent]],
    [SearchCriterion::AgencyReference, 'tkt-n', null, [$amber]],
    [SearchCriterion::AgencyReference, '77_A', null, [$amber]],
    [SearchCriterion::AgencyReference, '77', null, [$amber, $percent]],
    [SearchCriterion::SalesContact, 'ingrid nunez', null, [$amber]],
    [SearchCriterion::SalesContact, 'rep béta', null, [$represented]],
    [SearchCriterion::SalesContact, 'nobody here', null, []],
] as [$by, $text, $destination, $expected]) {
    check($search($by, $text, $destination) === array_column($expected, 'id'), 'Search by '.$by->value.': '.$text);
}
check($search(SearchCriterion::AgencyReference, '77', null, ['agency_id' => $agencyIds[1]]) === [$percent['id']]
    && $search(SearchCriterion::Destination, 'bahia', null, ['date_to' => '2031-04-01']) === [$amber['id']], 'Search combines with the existing filters');

// Records no longer available remain searchable; retired routes do not.
DB::table('apollo_parties_profiles')->where('operator_id', RES_OPERATOR)->whereIn('id', [$agencyIds[0], $contactIds[0]])->update(['active' => false]);
DB::table('apollo_catalog_places')->where('operator_id', RES_OPERATOR)->where('id', $cove)->update(['active' => false]);
DB::table('users')->where('id', $repB)->update(['is_active' => false]);
check($search(SearchCriterion::Agency, 'ambar') === [$amber['id']] && $search(SearchCriterion::SalesContact, 'ingrid') === [$amber['id']]
    && $search(SearchCriterion::SalesContact, 'rep beta') === [$represented['id']] && $search(SearchCriterion::Origin, 'caleta') === [$amber['id']], 'Unavailable records are still found');
$retiredRoute = DB::table('apollo_reservation_routes')->where('operator_id', RES_OPERATOR)->where('id', $amber['routes'][0]['id']);
(clone $retiredRoute)->update(['position' => null]);
check($search(SearchCriterion::Origin, 'caleta') === [], 'Retired routes are not searched');
(clone $retiredRoute)->update(['position' => 1]);

$reservationAccess->branch = 'branch-other';
check($search(SearchCriterion::Holder, 'maria') === [] && $search(SearchCriterion::SalesContact, 'rep beta') === [], 'Search respects the branch');
$reservationAccess->branch = null;
$reservationAccess->operator = 'operator-res-other';
foreach (SearchCriterion::cases() as $criterion) {
    check($search($criterion, 'an', $criterion === SearchCriterion::OriginDestination ? 'an' : null) === [], 'Search respects the operator: '.$criterion->value);
}
$reservationAccess->operator = RES_OPERATOR;
$searchPages = array_map(static fn (int $page): array => $reservations->list([], $page, new ReservationSearch(SearchCriterion::Holder, 'paged')), [1, 2]);
check(count($searchPages[0]['data']) === 25 && $searchPages[0]['has_more'] && count($searchPages[1]['data']) === 1 && ! $searchPages[1]['has_more'], 'Search results are paginated');

// Excursion and age pricing. A separate operator keeps the rates away from the other cases.
$reservationAccess->operator = 'operator-res-pricing';
$pricedAgency = (string) Str::uuid();
$pricedAgencyPartner = $partners->create(PartyKind::Agency, null, new PartnerDetails('Synthetic priced agency', null, null, null), $repA);
$partyStore->save('operator-res-pricing', new PartyProfile(PartyKind::Agency, $pricedAgency, $pricedAgencyPartner->id, null, true, 1, 'unused', []));
$tourId = (string) Str::uuid();
$tour = $app->make(Excursions::class)->applyExcursion(new ExcursionCommand($tourId, $tourId, 0, new ExcursionInput(
    'Synthetic priced excursion', null, true, 120, false, true, true, 1, 200, [1, 2, 3, 4, 5, 6, 7], [], [],
    [['id' => null, 'name' => 'Morning', 'departure_time' => '08:00', 'active' => true], ['id' => null, 'name' => 'Afternoon', 'departure_time' => '14:00', 'active' => true]], [],
)));
[$morning, $afternoon] = array_column($tour['shifts'], 'id');
$tourRate = static function (array $terms, ?string $id = null, int $revision = 0) use ($app, $tourId): string {
    $operation = (string) Str::uuid();
    $id ??= $operation;
    $terms += ['shift' => null, 'agency' => null, 'unit' => 'person', 'currency' => 'USD', 'amount' => '80.00', 'child' => null, 'infant' => null,
        'max'          => null, 'name' => null, 'capacity' => null, 'starts' => '2032-01-01', 'ends' => '2033-01-01', 'active' => true];
    $app->make(ExcursionRates::class)->apply(new ExcursionRateCommand($id, $operation, $revision, new ExcursionTerms(
        $tourId, $terms['shift'], $terms['agency'], $terms['unit'], $terms['currency'], $terms['amount'], $terms['child'], $terms['infant'],
        $terms['max'], $terms['name'], $terms['capacity'], $terms['starts'], $terms['ends'], $terms['active'],
    )));

    return $id;
};
/** @param array{int, int, int} $people */
$tourCommand = static fn (string $id, int $revision, ?RateChoice $choice, array $people = [2, 0, 0], string $date = '2032-01-05', ?string $shift = null, ?string $agency = null,
    bool $reactivate = false, ?string $operation = null, string $holder = 'Priced Holder'): ReservationCommand => new ReservationCommand(
        $id, $operation ?? ($revision === 0 ? $id : (string) Str::uuid()), $revision,
        new ReservationHeaderInput($holder, null, '8095550100', ...$people, members: [], language: null, publicNotes: null, internalNotes: null,
            source: $agency === null ? 'office' : 'agency', agencyId: $agency, contactId: null, agencyReference: null, hasAgencyReference: false, representativeUserId: null),
        [], new ExcursionReservationInput($tourId, $date, $shift ?? $morning, null, null, false, null, null, null, $choice), reactivate: $reactivate,
    );
$book = static fn (?RateChoice $choice, mixed ...$options): array => $reservations->apply($tourCommand((string) Str::uuid(), 0, $choice, ...$options));
$unpriced = ['rate_status' => 'pending', 'rate' => null, 'lines' => [], 'total' => null, 'total_status' => 'rate_pending'];
$priceOf = static fn (array $reservation): array => array_intersect_key($reservation['excursion'], $unpriced);

$waiting = $book(RateChoice::pending());
check($priceOf($waiting) === $unpriced && $priceOf($reservations->find($waiting['id'])) === $unpriced, 'Without a rate the excursion is confirmed as pending');
$perPerson = $tourRate(['child' => '40.00', 'infant' => '0.00']);
$conflicts(fn () => $book(RateChoice::pending()), 'rate_available', 'Pending is not a way around an authorized rate');
$pricedOperation = (string) Str::uuid();
$pricedCommand = $tourCommand($pricedOperation, 0, RateChoice::authorized($perPerson, 1), [2, 1, 1]);
$priced = $reservations->apply($pricedCommand);
check($priceOf($priced) === [
    'rate_status' => 'authorized',
    'rate'        => ['id' => $perPerson, 'revision' => 1, 'charge_unit' => 'person', 'currency' => 'USD', 'amount' => '80.00', 'child_amount' => '40.00',
        'infant_amount'    => '0.00', 'max_passengers' => null, 'unit_name' => null, 'unit_capacity' => null, 'units' => null],
    'lines' => [
        ['concept' => 'adult', 'quantity' => 2, 'unit_amount' => '80.00', 'subtotal' => '160.00'],
        ['concept' => 'child', 'quantity' => 1, 'unit_amount' => '40.00', 'subtotal' => '40.00'],
        ['concept' => 'infant', 'quantity' => 1, 'unit_amount' => '0.00', 'subtotal' => '0.00'],
    ],
    'total' => '200.00', 'total_status' => 'calculated',
] && $reservations->find($priced['id']) == $priced && $reservations->apply($pricedCommand) == $priced, 'The chosen rate is frozen and a retry replays it');
$conflicts(fn () => $reservations->apply($tourCommand($pricedOperation, 0, RateChoice::authorized($perPerson, 1, 2), [2, 1, 1])), 'conflict', 'A retry with other units is another intent');
$freeTour = $book(RateChoice::authorized($perPerson, 1), [0, 0, 2]);
check($freeTour['excursion']['total'] === '0.00' && $freeTour['excursion']['total_status'] === 'calculated'
    && $reservations->find($freeTour['id'])['excursion']['total'] === '0.00', 'A free excursion stores a zero total');

// Tray, list, search and calendar treat a pending excursion as a pending transfer.
$idsWith = static fn (string $status, ?ReservationSearch $by = null): array => array_column($reservations->list(['rate_status' => $status], 1, $by)['data'], 'id');
check($idsWith('pending') === [$waiting['id']] && count($idsWith('authorized')) === 2 && ! in_array($waiting['id'], $idsWith('authorized'), true)
    && $idsWith('pending', new ReservationSearch(SearchCriterion::Holder, 'priced')) === [$waiting['id']], 'The rate filter separates priced and pending excursions');
$statusOn = static fn (string $date): array => array_column($calendar->day($date, true, 1)['data'], 'rate_status', 'reservation_id');
check($statusOn('2032-01-05')[$waiting['id']] === 'pending' && $statusOn('2032-01-05')[$priced['id']] === 'authorized', 'The calendar shows the rate status of each excursion');

// A changed rate never recalculates what was frozen.
$tourRate(['child' => '45.00', 'infant' => '0.00', 'amount' => '90.00'], $perPerson, 1);
$conflicts(fn () => $book(RateChoice::authorized($perPerson, 1)), 'rate_changed', 'An older rate revision cannot be chosen');
$kept = $reservations->apply($tourCommand($priced['id'], 1, RateChoice::keep(), [2, 1, 1], holder: 'Edited Holder'));
check($priceOf($kept) === $priceOf($priced) && $kept['holder_name'] === 'Edited Holder', 'Keep preserves the frozen price');
$conflicts(fn () => $reservations->apply($tourCommand($priced['id'], 1, RateChoice::keep(), [2, 1, 1])), 'conflict', 'A stale revision is rejected');
foreach ([
    'passengers' => [[3, 1, 1]], 'date' => [[2, 1, 1], '2032-01-06'], 'shift' => [[2, 1, 1], '2032-01-05', $afternoon],
    'agency'     => [[2, 1, 1], '2032-01-05', null, $pricedAgency],
] as $what => $changed) {
    $conflicts(fn () => $reservations->apply($tourCommand($priced['id'], 2, RateChoice::keep(), ...$changed)), 'rate_selection_required', 'Changing the '.$what.' requires a new choice');
}
$repriced = $reservations->apply($tourCommand($priced['id'], 2, RateChoice::authorized($perPerson, 2), [3, 1, 1]));
check($repriced['excursion']['total'] === '315.00' && $repriced['excursion']['rate']['revision'] === 2, 'A new choice prices the new revision');

// Undeclared ages, shift, agency, currency and another operator.
$tourRate(['active' => false], $perPerson, 2);
$adultsOnly = $tourRate(['shift' => $afternoon, 'currency' => 'EUR', 'amount' => '70.00']);
$undeclaredChild = $book(RateChoice::authorized($adultsOnly, 1), [2, 1, 0], '2032-01-05', $afternoon);
check($undeclaredChild['excursion']['rate_status'] === 'authorized' && $undeclaredChild['excursion']['total'] === null && $undeclaredChild['excursion']['total_status'] === 'rule_pending'
    && $undeclaredChild['excursion']['lines'][1]['unit_amount'] === null && $undeclaredChild['excursion']['rate']['currency'] === 'EUR', 'An undeclared child amount leaves the total pending');
$conflicts(fn () => $book(RateChoice::authorized($adultsOnly, 1)), 'rate_changed', 'A rate of another shift is not compatible');
$conflicts(fn () => $book(RateChoice::authorized($adultsOnly, 1), [2, 0, 0], '2033-01-01', $afternoon), 'rate_changed', 'A rate outside its validity is not compatible');
$forAgency = $tourRate(['agency' => $pricedAgency, 'amount' => '60.00']);
$conflicts(fn () => $book(RateChoice::authorized($forAgency, 1)), 'rate_changed', 'An agency rate is not offered to a direct sale');
check($book(RateChoice::authorized($forAgency, 1), [2, 0, 0], '2032-01-05', null, $pricedAgency)['excursion']['total'] === '120.00', 'The agency buys at its rate');
$reservationAccess->operator = RES_OPERATOR;
$conflicts(fn () => $reservations->apply(new ReservationCommand($foreignTour = (string) Str::uuid(), $foreignTour, 0,
    new ReservationHeaderInput('Foreign rate', null, '8095550100', 2, 0, 0, [], null, null, null, 'office', null, null, null, false, null),
    [], new ExcursionReservationInput($excursionId, '2031-01-01', $shiftId, null, null, false, null, null, null, RateChoice::authorized($forAgency, 1)))),
    'rate_changed', 'A rate of another operator does not exist here');
fails(fn () => $reservations->find($priced['id']), ReservationNotFound::class);
$reservationAccess->operator = 'operator-res-pricing';

// Groups and units.
$forGroup = $tourRate(['unit' => 'group', 'max' => 10, 'amount' => '500.00']);
check($book(RateChoice::authorized($forGroup, 1), [6, 3, 1])['excursion']['total'] === '500.00', 'A group pays once');
$forUnit = $tourRate(['unit' => 'unit', 'name' => 'Buggy', 'capacity' => 2, 'amount' => '75.50']);
$conflicts(fn () => $book(RateChoice::authorized($forGroup, 1), [11, 0, 0]), 'rate_changed', 'A group over its maximum is not covered');
$fewest = $book(RateChoice::authorized($forUnit, 1), [3, 1, 1]);
$extraUnits = $book(RateChoice::authorized($forUnit, 1, 5), [3, 1, 1]);
check($fewest['excursion']['rate']['units'] === 3 && $fewest['excursion']['total'] === '226.50'
    && $extraUnits['excursion']['rate']['units'] === 5 && $extraUnits['excursion']['total'] === '377.50', 'Units default to the fewest and accept more');
foreach ([[$forUnit, 2], [$forGroup, 1]] as [$rateId, $units]) {
    try {
        $book(RateChoice::authorized($rateId, 1, $units), [3, 1, 1]);
        check(false, 'Invalid units must be rejected');
    } catch (ReservationFieldInvalid $invalid) {
        check($invalid->field === 'excursion.rate.units', 'Units that do not fit the rate name their field');
    }
}

// Suspend, edit, reactivate and restore follow the transfer rules.
$changeStatus($extraUnits['id'], 1, ReservationStatus::Suspended);
check($statusOn('2032-01-05')[$extraUnits['id']] === 'authorized', 'A suspended excursion keeps showing its current rate status');
$reservations->apply($tourCommand($extraUnits['id'], 2, RateChoice::authorized($forUnit, 1, 4), [3, 1, 1], '2032-01-07'));
$back = $reservations->apply($tourCommand($extraUnits['id'], 3, RateChoice::keep(), [3, 1, 1], '2032-01-07', reactivate: true));
check($back['status'] === 'active' && $back['excursion']['rate']['units'] === 4 && $back['excursion']['total'] === '302.00', 'Reactivation keeps the frozen units of a valid rate');
$restoredUnits = $restore($extraUnits['id'], 4, 1);
check($priceOf($restoredUnits) === $priceOf($extraUnits), 'Restoring recovers the rate and its units');
$changeStatus($extraUnits['id'], 5, ReservationStatus::Suspended);
$reservations->apply($tourCommand($extraUnits['id'], 6, RateChoice::authorized($forUnit, 1, 4), [3, 1, 1], '2032-01-08'));
$tourRate(['unit' => 'unit', 'name' => 'Buggy', 'capacity' => 2, 'amount' => '99.00'], $forUnit, 1);
$conflicts(fn () => $reservations->apply($tourCommand($extraUnits['id'], 7, RateChoice::keep(), [3, 1, 1], '2032-01-08', reactivate: true)), 'rate_changed', 'Reactivation cannot keep a rate that changed');
$conflicts(fn () => $restore($extraUnits['id'], 7, 1), 'rate_changed', 'Restoring cannot bring back a rate that changed');
$conflicts(fn () => $restore($priced['id'], 3, 1), 'rate_changed', 'Restoring cannot bring back an inactive rate');
$reservations->apply($tourCommand($waiting['id'], 1, RateChoice::keep(), holder: 'Still waiting'));
$conflicts(fn () => $restore($waiting['id'], 2, 1), 'rate_available', 'Restoring a pending version cannot skip an available rate');

// Operations receives the service without its price.
$operational = json_encode($app->make(OperationalRouteDirectory::class)->excursionsByReservationIds('operator-res-pricing', null, [$priced['id']]), JSON_THROW_ON_ERROR);
check(str_contains($operational, $priced['id']) && ! preg_match('/rate|amount|total|currency|315\.00/', $operational), 'Operations never receives the price');
check(! preg_match('/rate|amount|total|currency|315\.00/', json_encode($vouchers->preview($priced['id']), JSON_THROW_ON_ERROR)), 'The voucher never shows the price');

// Data written before this version: no price fields in snapshots.
$beforeRestoreKeys = $reservations->history($waiting['id'], 1)['data'];
DB::beginTransaction();
DB::statement('SET LOCAL session_replication_role = replica');
DB::statement("UPDATE apollo_reservation_changes SET
    before = before #- '{excursion,rate}' #- '{excursion,lines}' #- '{excursion,total_status}',
    after = after #- '{excursion,rate}' #- '{excursion,lines}' #- '{excursion,total_status}' WHERE operator_id = 'operator-res-pricing' AND entity_id = ?", [$waiting['id']]);
check($reservations->history($waiting['id'], 1)['data'] == $beforeRestoreKeys, 'Older excursion snapshots read as pending');
check($reservations->apply($tourCommand($waiting['id'], 0, null)) == $waiting, 'An older creation still replays');
DB::rollBack();

// Transfer person rates charge the declared ages.
$pricedAirport = (string) Str::uuid();
$pricedLodging = (string) Str::uuid();
$pricedZone = (string) Str::uuid();
DB::table('apollo_catalog_zones')->insert(['operator_id' => 'operator-res-pricing', 'id' => $pricedZone, 'name' => 'Priced Zone', 'code' => 'PRICED', 'active' => true, 'revision' => 1]);
DB::table('apollo_catalog_places')->insert([
    ['operator_id' => 'operator-res-pricing', 'id' => $pricedAirport, 'name' => 'Priced Airport', 'type' => 'airport', 'aliases' => '[]', 'active' => true, 'revision' => 1],
    ['operator_id' => 'operator-res-pricing', 'id' => $pricedLodging, 'name' => 'Priced Lodging', 'type' => 'lodging', 'aliases' => '[]', 'active' => true, 'revision' => 1],
]);
DB::table('apollo_catalog_place_zones')->insert(['operator_id' => 'operator-res-pricing', 'place_id' => $pricedLodging, 'zone_id' => $pricedZone, 'starts_on' => '2032-01-01', 'ends_on' => '2033-01-01']);
$busRate = (string) Str::uuid();
$busTerms = static fn (?string $child, ?string $infant, string $adult = '20.00'): TransferTerms => new TransferTerms($pricedAirport, $pricedZone, 'shared', 'Bus', 2997, 'person', 'USD', $adult,
    '2032-01-01', '2033-01-01', null, true, false, $child, $infant);
$app->make(TransferRates::class)->apply(new TransferRateCommand($busRate, $busRate, 0, $busTerms(null, '0.00'), true));
$ride = static function (string $id, int $revision, RateChoice $choice, array $people) use ($reservations, $pricedAirport, $pricedLodging): array {
    $routeId = $revision === 0 ? null : $reservations->find($id)['routes'][0]['id'];

    return $reservations->apply(new ReservationCommand($id, $revision === 0 ? $id : (string) Str::uuid(), $revision,
        new ReservationHeaderInput('Ride', null, null, ...$people, members: [], language: null, publicNotes: null, internalNotes: null, source: 'office',
            agencyId: null, contactId: null, agencyReference: null, hasAgencyReference: false, representativeUserId: null),
        [new ReservationRouteInput($pricedAirport, $pricedLodging, ReservationText::parseInstant('2032-01-05T10:00:00-04:00'), 'shared', null, $choice, $routeId)]));
};
$undeclaredRide = $ride((string) Str::uuid(), 0, RateChoice::authorized($busRate, 1), [2, 1, 0])['routes'][0];
check($undeclaredRide['total'] === null && $undeclaredRide['total_status'] === 'rule_pending' && $undeclaredRide['rate']['child_amount'] === null, 'A transfer with undeclared children stays pending');
$freeRide = $ride((string) Str::uuid(), 0, RateChoice::authorized($busRate, 1), [0, 0, 1]);
check($freeRide['routes'][0]['total'] === '0.00' && $freeRide['routes'][0]['total_status'] === 'calculated', 'A free transfer stores a zero total');
$app->make(TransferRates::class)->apply(new TransferRateCommand($busRate, (string) Str::uuid(), 1, $busTerms('10.50', '0.00'), true));
$agedRide = $ride((string) Str::uuid(), 0, RateChoice::authorized($busRate, 2), [2, 3, 1]);
check($agedRide['routes'][0]['total'] === '71.50' && $agedRide['routes'][0]['rate']['child_amount'] === '10.50' && $agedRide['routes'][0]['rate']['infant_amount'] === '0.00',
    'A transfer charges the declared ages');
check($ride($freeRide['id'], 1, RateChoice::keep(), [0, 0, 1])['routes'][0] == $freeRide['routes'][0], 'Keep does not recalculate a transfer');
$app->make(TransferRates::class)->apply(new TransferRateCommand($busRate, (string) Str::uuid(), 2, $busTerms('9999999999.99', '9999999999.99', '9999999999.99'), true));
check($ride((string) Str::uuid(), 0, RateChoice::authorized($busRate, 3), [999, 999, 999])['routes'][0]['total'] === '29969999999970.03', 'The largest possible total fits');
DB::beginTransaction();
DB::statement('SET LOCAL session_replication_role = replica');
DB::statement("UPDATE apollo_reservation_changes SET after = after #- '{routes,0,rate,child_amount}' #- '{routes,0,rate,infant_amount}'
    WHERE operator_id = 'operator-res-pricing' AND entity_id = ?", [$agedRide['id']]);
$olderRide = $reservations->history($agedRide['id'], 1)['data'][0]['after']['routes'][0]['rate'];
check($olderRide['child_amount'] === null && $olderRide['infant_amount'] === null, 'Older transfer snapshots read as undeclared');
DB::rollBack();

// PostgreSQL rejects incoherent prices.
$pricedRow = static fn (string $id) => DB::table('apollo_reservation_excursions')->where('operator_id', 'operator-res-pricing')->where('reservation_id', $id);
foreach ([
    [$priced['id'], ['total_amount' => null]], [$priced['id'], ['total_amount'    => -1]], [$priced['id'], ['rate_units' => 1]], [$priced['id'], ['rate_status' => 'pending']],
    [$priced['id'], ['rate_lines' => null]], [$priced['id'], ['rate_lines'        => '[]']], [$priced['id'], ['rate_charge_unit' => 'group']], [$priced['id'], ['total_status' => 'rate_pending']],
    [$fewest['id'], ['rate_units' => null]], [$fewest['id'], ['rate_child_amount' => '1.00']], [$waiting['id'], ['rate_amount' => '1.00']], [$waiting['id'], ['total_amount' => '0.00']],
] as [$rowId, $incoherent]) {
    DB::beginTransaction();
    try {
        $pricedRow($rowId)->update($incoherent);
        check(false, 'Incoherent excursion price accepted: '.json_encode($incoherent));
    } catch (QueryException $error) {
        check($error->getCode() === '23514', 'Excursion price constraint');
    } finally {
        DB::rollBack();
    }
}
try {
    $pricingMigration->down();
    check(false, 'Pricing rollback must refuse once prices exist');
} catch (QueryException $error) {
    check($error->getCode() === 'P0001' && str_contains($error->getMessage(), 'Cannot downgrade reservations with excursion rates, age amounts, free totals or oversized transfer totals'), 'Pricing rollback explains its refusal');
}
check($reservations->find($priced['id']) == $repriced, 'A rejected rollback preserves the price');
$reservationAccess->capabilities = ['reservations.view'];
fails(fn () => $book(RateChoice::authorized($forGroup, 1)), AccessDenied::class);
$reservationAccess->capabilities = null;
$reservationAccess->operator = RES_OPERATOR;

// Operational status endpoint parity: multi-route mixed states, no-show, withdrawn, no-mission, excursion, branch/operator/permission isolation, and no leakage.
$multiOpsRes = $transfer((string) Str::uuid(), 0, [
    [null, '2032-03-01T08:00:00-04:00'],
    [null, '2032-03-01T12:00:00-04:00'],
    [null, '2032-03-01T16:00:00-04:00'],
    [null, '2032-03-01T20:00:00-04:00'],
]);
[$opsRouteA, $opsRouteB, $opsRouteC, $opsRouteD] = array_column($multiOpsRes['routes'], 'id');
$missionOf = static fn (string $column, string $value): string => (string) DB::table('apollo_operations_services as svc')
    ->join('apollo_operations_mission_services as ms', function ($join): void {
        $join->on('ms.operator_id', '=', 'svc.operator_id')->on('ms.service_id', '=', 'svc.id');
    })
    ->where('svc.operator_id', RES_OPERATOR)
    ->where('svc.'.$column, $value)
    ->value('ms.mission_id');
DB::table('apollo_operations_missions')->where('operator_id', RES_OPERATOR)->where('id', $missionOf('route_id', $opsRouteA))
    ->update([
        'planning_status'  => 'assigned',
        'assignment_kind'  => 'own',
        'driver_name'      => 'PRIVATE-DRIVER',
        'vehicle_label'    => 'PRIVATE-VEHICLE',
        'execution_status' => 'completed',
    ]);
DB::table('apollo_operations_missions')->where('operator_id', RES_OPERATOR)->where('id', $missionOf('route_id', $opsRouteB))
    ->update([
        'planning_status'  => 'assigned',
        'assignment_kind'  => 'own',
        'driver_name'      => 'PRIVATE-DRIVER-B',
        'vehicle_label'    => 'PRIVATE-VEHICLE-B',
        'execution_status' => 'no_show',
        'no_show_evidence' => json_encode(['reason' => 'PRIVATE-NOSHOW-REASON', 'wait_minutes' => 15, 'contact_attempts' => []], JSON_THROW_ON_ERROR),
    ]);
DB::table('apollo_operations_missions')->where('operator_id', RES_OPERATOR)->where('id', $missionOf('route_id', $opsRouteC))
    ->update([
        'planning_status'  => 'assigned',
        'assignment_kind'  => 'own',
        'driver_name'      => 'PRIVATE-DRIVER-C',
        'vehicle_label'    => 'PRIVATE-VEHICLE-C',
        'execution_status' => 'in_progress',
    ]);
DB::beginTransaction();
DB::statement('SET LOCAL session_replication_role = replica');
DB::table('apollo_operations_services')->where('operator_id', RES_OPERATOR)->where('route_id', $opsRouteD)->delete();
$multiOpsResult = $reservations->operationalStatus($multiOpsRes['id']);
check($multiOpsResult === [
    'reservation_id' => $multiOpsRes['id'],
    'type'           => 'transfer',
    'routes'         => [
        ['route_id' => $opsRouteA, 'operational' => ['mission' => 'open', 'planning_status' => 'assigned', 'execution_status' => 'completed']],
        ['route_id' => $opsRouteB, 'operational' => ['mission' => 'open', 'planning_status' => 'assigned', 'execution_status' => 'no_show']],
        ['route_id' => $opsRouteC, 'operational' => ['mission' => 'open', 'planning_status' => 'assigned', 'execution_status' => 'in_progress']],
        ['route_id' => $opsRouteD, 'operational' => ['mission' => 'none', 'planning_status' => null, 'execution_status' => null]],
    ],
], 'Operational status returns distinct states per transfer route including none when no mission exists');
$multiOpsJson = json_encode($multiOpsResult, JSON_THROW_ON_ERROR);
check(! str_contains($multiOpsJson, 'PRIVATE-') && ! str_contains($multiOpsJson, 'driver') && ! str_contains($multiOpsJson, 'vehicle')
    && ! str_contains($multiOpsJson, 'supplier') && ! str_contains($multiOpsJson, 'evidence') && ! str_contains($multiOpsJson, 'reason'),
    'Operational status never leaks driver, vehicle, supplier, evidence or reason');
$detailJson = json_encode($reservations->find($multiOpsRes['id']), JSON_THROW_ON_ERROR);
$voucherJson = json_encode($vouchers->preview($multiOpsRes['id']), JSON_THROW_ON_ERROR);
$historyJson = json_encode($reservations->history($multiOpsRes['id'], 1), JSON_THROW_ON_ERROR);
check(! str_contains($detailJson, 'execution_status') && ! str_contains($voucherJson, 'execution_status') && ! str_contains($historyJson, 'execution_status'),
    'Reservation detail, voucher and history never include operational status');
DB::rollBack();

$excOpsId = (string) Str::uuid();
$excursionOnOps = $reservations->apply(new ReservationCommand(
    $excOpsId, $excOpsId, 0,
    new ReservationHeaderInput('Excursion Ops Holder', null, '8095550100', 2, 0, 0, [], null, null, null, 'office', null, null, null, false, null),
    [], new ExcursionReservationInput($excursionId, '2032-03-03', $shiftId, null, $supplierId, true, '07:20', null, null, supplierReason: 'Servicio urgente'),
));
check($reservations->operationalStatus($excOpsId) === [
    'reservation_id' => $excOpsId,
    'type'           => 'excursion',
    'operational'    => ['mission' => 'open', 'planning_status' => 'assigned', 'execution_status' => 'pending'],
], 'Operational status returns open state for an active excursion');
$changeStatus($excOpsId, 1, ReservationStatus::Suspended);
check($reservations->operationalStatus($excOpsId) === [
    'reservation_id' => $excOpsId,
    'type'           => 'excursion',
    'operational'    => ['mission' => 'withdrawn', 'planning_status' => 'assigned', 'execution_status' => 'pending'],
], 'Operational status reports withdrawn state when suspended');

$reservationAccess->capabilities = ['rates.view'];
fails(fn () => $reservations->operationalStatus($excOpsId), AccessDenied::class);
$reservationAccess->capabilities = ['reservations.view'];
check($reservations->operationalStatus($excOpsId)['type'] === 'excursion', 'reservations.view can read operational status');
$reservationAccess->branch = 'branch-other';
fails(fn () => $reservations->operationalStatus($excOpsId), ReservationNotFound::class);
$reservationAccess->branch = null;
$reservationAccess->operator = 'operator-other';
fails(fn () => $reservations->operationalStatus($excOpsId), ReservationNotFound::class);
$reservationAccess->operator = RES_OPERATOR;
fails(fn () => $reservations->operationalStatus((string) Str::uuid()), ReservationNotFound::class);
fails(fn () => $reservations->operationalStatus('not-a-uuid'), ReservationNotFound::class);
$reservationAccess->capabilities = null;

// Voucher issues: append-only, idempotent and frozen, whatever happens to the reservation or the configuration later.
$bookVoucher = static function (string $instant) use ($reservations): string {
    $id = (string) Str::uuid();
    $reservations->apply(reservationCommand($id, $id, 0, $instant, RateChoice::pending()));

    return $id;
};
$voucherReservation = $bookVoucher('2031-05-10T10:00:00-04:00');
$issueVoucher = static fn (int $revision, ?string $operation = null, ?string $target = null): array => $vouchers->issue(
    new VoucherIssueCommand($target ?? $voucherReservation, $operation ?? (string) Str::uuid(), $revision),
);
$voucherRows = static fn () => DB::table('apollo_reservation_voucher_issues')->where('operator_id', RES_OPERATOR)->where('reservation_id', $voucherReservation);
$voucherOperation = (string) Str::uuid();
$firstIssue = $issueVoucher(1, $voucherOperation);
$firstPdf = $vouchers->download($voucherReservation, $firstIssue['id']);
check($firstIssue['id'] === $voucherOperation && $firstIssue['revision'] === 1 && str_starts_with($firstPdf['pdf'], '%PDF-')
    && $firstPdf['filename'] === 'voucher-'.$reservations->find($voucherReservation)['code'].'.pdf', 'Issuing records a PDF named after the code');
check($issueVoucher(1, $voucherOperation) === $firstIssue && $issueVoucher(1) === $firstIssue && $voucherRows()->count() === 1,
    'Repeating the operation or the content returns the recorded issue');
$issueRow = $voucherRows()->first();
$issuedContent = json_decode($issueRow->content, true, flags: JSON_THROW_ON_ERROR);
check((int) $issueRow->actor_user_id === 1 && $issueRow->actor_membership_id === 'b518f09e-fe26-4bd0-90a9-be1262486314'
    && $issuedContent == $vouchers->preview($voucherReservation) && $issuedContent['company']['trade_name'] === config('apollo_voucher.trade_name')
    && $issuedContent['instructions'] !== [], 'An issue keeps its actor and the content and texts it printed');
$conflicts(fn () => $issueVoucher(2), 'conflict', 'Issuing requires the current revision');
$conflicts(fn () => $issueVoucher(1, $voucherOperation, $bookVoucher('2031-05-11T10:00:00-04:00')), 'conflict', 'An operation cannot move to another reservation');

// An issue recorded before routes printed their own travelers keeps its document and its operation.
$earlierReservation = (string) Str::uuid();
$earlierOperation = (string) Str::uuid();
$reservations->apply(new ReservationCommand(
    $earlierReservation,
    $earlierReservation,
    0,
    new ReservationHeaderInput('Titular Anterior', null, null, 2, 0, 0, [], null, null, null, 'office', null, null, null, false, null),
    [
        new ReservationRouteInput(RES_AIRPORT, RES_LODGING, ReservationText::parseInstant('2031-05-13T10:00:00-04:00'), 'private', null, RateChoice::pending()),
        new ReservationRouteInput(RES_AIRPORT, RES_LODGING, ReservationText::parseInstant('2031-05-16T10:00:00-04:00'), 'private', null, RateChoice::pending(), null, 'Encargada Propia', 1, 1, 0),
    ],
));
$currentContent = $vouchers->preview($earlierReservation);
check(array_column($currentContent['routes'], 'lead_name') === [null, 'Encargada Propia']
    && array_column($currentContent['routes'], 'passengers') === [null, ['adults' => 1, 'children' => 1, 'infants' => 0]], 'Each route shows only its own travelers');
$earlierContent = [...$currentContent, 'routes' => array_map(static fn (array $route): array => array_diff_key($route, ['lead_name' => null, 'passengers' => null]), $currentContent['routes'])];
$earlierPdf = "%PDF-1.7\nemitido antes del cambio\n%%EOF\n";
DB::table('apollo_reservation_voucher_issues')->insert([
    ...array_diff_key((array) $issueRow, ['pdf' => null]),
    'operation_id'   => $earlierOperation,
    'reservation_id' => $earlierReservation,
    'fingerprint'    => hash('sha256', json_encode([1, $earlierContent, null], JSON_THROW_ON_ERROR)),
    'content'        => json_encode($earlierContent, JSON_THROW_ON_ERROR),
    'pdf'            => $earlierPdf,
]);
DB::table('apollo_reservation_voucher_requests')->insert([
    'operator_id'         => RES_OPERATOR,
    'operation_id'        => $earlierOperation,
    'issue_id'            => $earlierOperation,
    'actor_user_id'       => $issueRow->actor_user_id,
    'actor_membership_id' => $issueRow->actor_membership_id,
    'requested_at'        => $issueRow->issued_at,
]);
$renewedIssue = $issueVoucher(1, null, $earlierReservation);
check($issueVoucher(1, $earlierOperation, $earlierReservation)['id'] === $earlierOperation && $renewedIssue['id'] !== $earlierOperation
    && $issueVoucher(1, null, $earlierReservation) === $renewedIssue, 'The new design is issued once and the earlier operation keeps its issue');
check($vouchers->download($earlierReservation, $earlierOperation)['pdf'] === $earlierPdf
    && str_starts_with($vouchers->download($earlierReservation, $renewedIssue['id'])['pdf'], '%PDF-'), 'An issue without the new fields is still downloaded as it was');

$reservations->apply(reservationCommand($voucherReservation, (string) Str::uuid(), 1, '2031-05-10T10:00:00-04:00', RateChoice::pending(), 'Titular Corregido'));
$secondIssue = $issueVoucher(2);
check($secondIssue['id'] !== $firstIssue['id'] && $voucherRows()->count() === 2, 'A changed reservation is issued again');
check($vouchers->download($voucherReservation, $firstIssue['id']) === $firstPdf
    && $vouchers->download($voucherReservation, $secondIssue['id'])['pdf'] !== $firstPdf['pdf'], 'An earlier issue keeps its exact document');
check($issueVoucher(1, $voucherOperation) === $firstIssue, 'A late retry still returns its own issue');
config(['apollo_voucher.phone' => '809-555-0142']);
$thirdIssue = $app->make(Vouchers::class)->issue(new VoucherIssueCommand($voucherReservation, (string) Str::uuid(), 2));
check($thirdIssue['id'] !== $secondIssue['id'] && $vouchers->download($voucherReservation, $firstIssue['id']) === $firstPdf, 'Changed texts are issued again without touching earlier issues');

foreach ([
    fn () => $voucherRows()->update(['revision' => 2]),
    fn () => $voucherRows()->delete(),
    fn () => DB::statement('TRUNCATE apollo_reservation_voucher_issues'),
] as $mutation) {
    fails($mutation, QueryException::class);
}
$reservationAccess->capabilities = ['reservations.write'];
fails(fn () => $issueVoucher(2), AccessDenied::class);
fails(fn () => $vouchers->download($voucherReservation, $firstIssue['id']), AccessDenied::class);
$reservationAccess->capabilities = null;
foreach (['branch' => 'branch-other', 'operator' => 'operator-res-other'] as $scope => $foreign) {
    [$own, $reservationAccess->{$scope}] = [$reservationAccess->{$scope}, $foreign];
    fails(fn () => $issueVoucher(2), ReservationNotFound::class);
    fails(fn () => $vouchers->download($voucherReservation, $firstIssue['id']), ReservationNotFound::class);
    $reservationAccess->{$scope} = $own;
}
fails(fn () => $vouchers->download($voucherReservation, (string) Str::uuid()), ReservationNotFound::class);
fails(fn () => $app->make(VoucherIssueStore::class)->pdf(RES_OPERATOR, (string) Str::uuid()), RecordNotFoundException::class);

// Voucher settings: the server configuration until the operator saves its own, then append-only revisions.
$settingsRows = static fn () => DB::table('apollo_reservation_voucher_settings')->where('operator_id', RES_OPERATOR);
$initial = $voucherSettings->show();
check($initial['revision'] === 0 && $initial['saved_at'] === null && $initial['company']['trade_name'] === config('apollo_voucher.trade_name')
    && $voucherSettings->history(1) === ['data' => [], 'page' => 1, 'has_more' => false], 'Without saved settings the installation values are shown');
$syntheticLogo = static function (int $blue): string {
    $image = imagecreatetruecolor(60, 30);
    imagefill($image, 0, 0, (int) imagecolorallocate($image, 20, 80, $blue));
    ob_start();
    imagepng($image);

    return (string) ob_get_clean();
};
$settingsOperation = (string) Str::uuid();
$firstCommand = voucherSettingsCommand('Marca Uno', 0, $settingsOperation, $syntheticLogo(120));
$firstSettings = $voucherSettings->save($firstCommand);
check($firstSettings['revision'] === 1 && $firstSettings['company']['trade_name'] === 'Marca Uno' && array_keys($firstSettings['company']) === array_keys(VoucherBrand::COMPANY)
    && $firstSettings['logo'] !== null && $voucherSettings->show() === $firstSettings, 'Saved settings are the current ones, with their fields in printing order');
check($voucherSettings->save($firstCommand) === $firstSettings && $settingsRows()->count() === 1, 'Repeating a save records nothing');
$conflicts(fn () => $voucherSettings->save(voucherSettingsCommand('Otra Intención', 0, $settingsOperation)), 'conflict', 'An operation keeps its intent');
$conflicts(fn () => $voucherSettings->save(voucherSettingsCommand('Marca Tardía', 0, (string) Str::uuid())), 'conflict', 'Saving requires the current revision');

$brandedOperation = (string) Str::uuid();
$brandedIssue = $issueVoucher(2, $brandedOperation);
$brandedPdf = $vouchers->download($voucherReservation, $brandedIssue['id']);
check(! in_array($brandedIssue['id'], [$firstIssue['id'], $secondIssue['id'], $thirdIssue['id']], true) && str_contains($brandedPdf['pdf'], '/Subtype /Image')
    && $vouchers->preview($voucherReservation)['company']['trade_name'] === 'Marca Uno'
    && $vouchers->download($voucherReservation, $firstIssue['id']) === $firstPdf, 'The next issue prints the settings and earlier ones stay');
$reusedOperation = (string) Str::uuid();
check($issueVoucher(2, $reusedOperation) === $brandedIssue, 'The same content reuses its issue');

$secondSettings = $voucherSettings->save(voucherSettingsCommand('Marca Dos', 1, (string) Str::uuid()));
check($secondSettings['logo'] === $firstSettings['logo'], 'Saving without a new logo keeps the current one');
check($issueVoucher(2, $reusedOperation) === $brandedIssue && $issueVoucher(2, $brandedOperation) === $brandedIssue
    && $issueVoucher(2)['id'] !== $brandedIssue['id'], 'An operation returns its issue even after the settings change');
$requests = DB::table('apollo_reservation_voucher_requests')->where('operator_id', RES_OPERATOR)->where('issue_id', $brandedIssue['id']);
check((clone $requests)->pluck('operation_id')->sort()->values()->all() === collect([$brandedOperation, $reusedOperation])->sort()->values()->all()
    && (clone $requests)->where('actor_user_id', 1)->where('actor_membership_id', 'b518f09e-fe26-4bd0-90a9-be1262486314')->count() === 2, 'Every request is recorded once with who made it');

$settingsConnection = 'settings-'.Str::random(8);
$settingsProcess = new Process([PHP_BINARY, __FILE__, 'settings-contender'], input: json_encode(['revision' => 2, 'connection' => $settingsConnection], JSON_THROW_ON_ERROR), timeout: 55);
$settingsContender = postgresContender($settingsProcess, $settingsConnection, fn () => $voucherSettings->save(voucherSettingsCommand('Marca Ganadora', 2, (string) Str::uuid(), removeLogo: true)));
check(json_decode($settingsContender, true, flags: JSON_THROW_ON_ERROR) === ['error' => 'conflict'] && $voucherSettings->show()['company']['trade_name'] === 'Marca Ganadora'
    && $voucherSettings->show()['logo'] === null && $settingsRows()->count() === 3, 'Of two simultaneous saves only one is kept');

$settingsHistory = $voucherSettings->history(1)['data'];
check(array_column(array_column($settingsHistory, 'after'), 'revision') === [3, 2, 1] && $settingsHistory[2]['before'] === null
    && $settingsHistory[0]['before'] === $settingsHistory[1]['after'] && $settingsHistory[0]['after']['logo_fingerprint'] === null
    && $settingsHistory[1]['after']['logo_fingerprint'] === hash('sha256', (string) base64_decode((string) $firstSettings['logo'])), 'The history links every revision with the previous one');
foreach (range(4, 27) as $revision) {
    $voucherSettings->save(voucherSettingsCommand('Marca '.$revision, $revision - 1, (string) Str::uuid()));
}
$firstPage = $voucherSettings->history(1);
check(count($firstPage['data']) === 25 && $firstPage['has_more'] && $firstPage['data'][24]['before']['revision'] === 2
    && array_column(array_column($voucherSettings->history(2)['data'], 'after'), 'revision') === [2, 1], 'The history is paged without losing the previous revision');

foreach (['apollo_reservation_voucher_settings' => ['actor_user_id' => 2], 'apollo_reservation_voucher_requests' => ['actor_user_id' => 2]] as $table => $values) {
    fails(fn () => DB::table($table)->where('operator_id', RES_OPERATOR)->update($values), QueryException::class);
    fails(fn () => DB::table($table)->where('operator_id', RES_OPERATOR)->delete(), QueryException::class);
    fails(fn () => DB::statement('TRUNCATE '.$table), QueryException::class);
}
$reservationAccess->capabilities = ['reservations.view', 'reservations.write', 'configuration.manage'];
foreach ([fn () => $voucherSettings->show(), fn () => $voucherSettings->history(1), fn () => $voucherSettings->save(voucherSettingsCommand('Marca Ajena', 27, (string) Str::uuid()))] as $denied) {
    fails($denied, AccessDenied::class);
}
$reservationAccess->capabilities = null;
$reservationAccess->branch = 'branch-other';
fails(fn () => $voucherSettings->show(), AccessDenied::class);
$reservationAccess->branch = null;
$reservationAccess->operator = 'operator-res-other';
check($voucherSettings->show()['revision'] === 0 && $voucherSettings->history(1)['data'] === [], 'Settings of another operator are never shown');
$reservationAccess->operator = RES_OPERATOR;

$changeStatus($voucherReservation, 2, ReservationStatus::Suspended);
$conflicts(fn () => $issueVoucher(3), 'voucher_unavailable', 'A suspended reservation has no voucher to issue');
$conflicts(fn () => $vouchers->download($voucherReservation, $firstIssue['id']), 'voucher_unavailable', 'Nor an earlier one to download');
$reactivate($voucherReservation, 3, '2031-05-12T10:00:00-04:00', RateChoice::pending());
check($vouchers->download($voucherReservation, $firstIssue['id']) === $firstPdf && $issueVoucher(4)['revision'] === 4, 'Reactivating brings the vouchers back');
$changeStatus($voucherReservation, 4, ReservationStatus::Cancelled, 'Motivo sintético');
$conflicts(fn () => $issueVoucher(5), 'voucher_unavailable', 'A cancelled reservation has no voucher to issue');

$voucherMigrations = array_map(static fn (string $name) => require $root.'/modules/Apollo/Reservations/database/migrations/2026_12_30_00000'.$name.'.php', [
    'requests' => '4_create_reservation_voucher_requests', 'settings' => '3_create_reservation_voucher_settings',
]);
$voucherMigration = require $root.'/modules/Apollo/Reservations/database/migrations/2026_12_30_000002_create_reservation_voucher_issues.php';
DB::beginTransaction();
try {
    foreach ($voucherMigrations as $table => $migration) {
        fails(fn () => DB::transaction(fn () => $migration->down()), QueryException::class);
        DB::statement('SET LOCAL session_replication_role = replica');
        DB::table('apollo_reservation_voucher_'.$table)->delete();
        DB::statement('SET LOCAL session_replication_role = origin');
        $migration->down();
    }
    $voucherMigrations['requests']->up();
    $backfilled = DB::table('apollo_reservation_voucher_requests')->whereColumn('operation_id', 'issue_id');
    check($backfilled->count() === DB::table('apollo_reservation_voucher_issues')->count(), 'Vouchers issued before the registry keep their own request');
    $voucherMigrations['requests']->down();
    fails(fn () => DB::transaction(fn () => $voucherMigration->down()), QueryException::class);
    DB::statement('SET LOCAL session_replication_role = replica');
    DB::table('apollo_reservation_voucher_issues')->delete();
    DB::statement('SET LOCAL session_replication_role = origin');
    $voucherMigration->down();
    $voucherMigration->up();
    $voucherMigrations['settings']->up();
    $voucherMigrations['requests']->up();
    check($voucherRows()->count() === 0 && $settingsRows()->count() === 0, 'The voucher tables only roll back without losing anything');
} finally {
    DB::rollBack();
}

require __DIR__.'/calendar-volume.php';

echo "Apollo reservations PostgreSQL constraints, sequences, concurrency and audit verified\n";
