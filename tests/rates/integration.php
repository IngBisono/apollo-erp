<?php

declare(strict_types=1);

use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Parties\Application\PartnerDirectory;
use Apollo\Parties\Application\PartyStore;
use Apollo\Parties\Contracts\AgencyDirectory;
use Apollo\Parties\Domain\PartnerDetails;
use Apollo\Parties\Domain\PartyKind;
use Apollo\Parties\Domain\PartyProfile;
use Apollo\Rates\Application\ExcursionRateCommand;
use Apollo\Rates\Application\ExcursionRates;
use Apollo\Rates\Application\RateConflict;
use Apollo\Rates\Application\RateNotFound;
use Apollo\Rates\Application\SupplierRateCommand;
use Apollo\Rates\Application\SupplierTransferRates;
use Apollo\Rates\Application\TransferRateCommand;
use Apollo\Rates\Application\TransferRates;
use Apollo\Rates\Contracts\ExcursionRateOptions;
use Apollo\Rates\Contracts\ExcursionRateSearch;
use Apollo\Rates\Contracts\TransferRateOptions;
use Apollo\Rates\Contracts\TransferRateSearch;
use Apollo\Rates\Domain\ExcursionTerms;
use Apollo\Rates\Domain\SupplierTerms;
use Apollo\Rates\Domain\TransferTerms;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Symfony\Component\Process\Process;
use Webkul\Security\Models\User;

require dirname(__DIR__).'/identity/support.php';
require dirname(__DIR__).'/core/postgres-contention.php';
$app = require $root.'/apps/apollo/bootstrap.php';
$app->make(Kernel::class)->bootstrap();
set_exception_handler(function (Throwable $error): void {
    $site = basename($error->getFile()) === 'support.php' ? $error->getTrace()[0] : [];
    fwrite(STDERR, 'Rates fixture: '.$error::class.' at '.basename($site['file'] ?? $error->getFile()).':'.($site['line'] ?? $error->getLine()).PHP_EOL);
    exit(1);
});
check(str_starts_with((string) getenv('APOLLO_TEST_CONTAINER'), 'apollo-session-') &&
    DB::getDriverName() === 'pgsql' && DB::getDatabaseName() === 'apollo_session_test', 'Disposable PostgreSQL required');

const RATE_OPERATOR = 'operator-rate-fixture';
const ORIGIN = '3bc2c1c8-f340-401d-811b-9173a47c5e33';
const ZONE = '78b34034-f6ed-43c3-b4be-c919558a9bf7';
const EXCURSION = '5d0f3f6e-3c0b-4a57-8f0e-6a4f1f0d2b11';
const MORNING = '5d0f3f6e-3c0b-4a57-8f0e-6a4f1f0d2b12';
const EVENING = '5d0f3f6e-3c0b-4a57-8f0e-6a4f1f0d2b13';
const LODGING = '3411b15b-2200-4a85-99e4-48df3c964f51';
$app->instance(OperatorAccess::class, new class implements OperatorAccess
{
    public function authorizeAny(array $capabilities): AuthorizedActor
    {
        return new AuthorizedActor(1, 'a518f09e-fe26-4bd0-90a9-be1262486314', RATE_OPERATOR, null);
    }
});
$rates = $app->make(TransferRates::class);

function rateCommand(string $operation, string $vehicle): TransferRateCommand
{
    return new TransferRateCommand($operation, $operation, 0, new TransferTerms(
        ORIGIN, ZONE, 'shared', $vehicle, 10, 'person', 'DOP', '9999999999.99', '2031-01-01', '2031-06-01', null, true,
    ));
}

function excursionTerms(array $changes = []): ExcursionTerms
{
    return new ExcursionTerms(...array_values([...[
        'excursion' => EXCURSION, 'shift' => null, 'agency' => null, 'unit' => 'person', 'currency' => 'USD', 'amount' => '80.00', 'child' => '40.05',
        'infant'    => null, 'max' => null, 'name' => null, 'capacity' => null, 'starts' => '2031-01-01', 'ends' => '2031-06-01', 'active' => true,
    ], ...$changes]));
}

function supplierTransferCommand(string $id, string $supplier, array $changes = [], int $revision = 0): SupplierRateCommand
{
    $terms = [...['vehicle' => 'Autobús', 'currency' => 'DOP', 'amount' => '25.00', 'starts' => '2031-01-01', 'ends' => '2031-06-01', 'active' => true, 'both' => false], ...$changes];

    return new SupplierRateCommand($id, $revision === 0 ? $id : (string) Str::uuid(), $revision, new SupplierTerms($supplier, new TransferTerms(
        ORIGIN, ZONE, 'shared', $terms['vehicle'], 10, 'person', $terms['currency'], $terms['amount'], $terms['starts'], $terms['ends'], null, $terms['active'],
        $terms['both'], '12.50', null,
    )));
}

$excursionRates = $app->make(ExcursionRates::class);
if (($argv[1] ?? '') === 'supplier-contender') {
    $input = json_decode(file_get_contents('php://stdin'), true, flags: JSON_THROW_ON_ERROR);
    DB::select("SELECT set_config('application_name', ?, false)", [$input['connection']]);
    DB::statement("SET lock_timeout = '35s'");
    try {
        $app->make(SupplierTransferRates::class)->apply(supplierTransferCommand($input['id'], $input['supplier'],
            ['vehicle' => '  AUTOBUS  ', 'currency' => 'USD', 'starts' => '2031-05-31', 'ends' => null]));
        check(false, 'Competing active supplier rate must lose');
    } catch (RateConflict $conflict) {
        echo json_encode(['existing_id' => $conflict->existingId], JSON_THROW_ON_ERROR);
    }
    exit;
}
if (($argv[1] ?? '') === 'excursion-contender') {
    $input = json_decode(file_get_contents('php://stdin'), true, flags: JSON_THROW_ON_ERROR);
    DB::select("SELECT set_config('application_name', ?, false)", [$input['connection']]);
    DB::statement("SET lock_timeout = '35s'");
    try {
        $excursionRates->apply(new ExcursionRateCommand($input['id'], $input['id'], 0, excursionTerms(['starts' => '2031-05-31', 'ends' => null])));
        check(false, 'Competing active excursion rate must lose');
    } catch (RateConflict $conflict) {
        echo json_encode(['existing_id' => $conflict->existingId], JSON_THROW_ON_ERROR);
    }
    exit;
}

if (($argv[1] ?? '') === 'contender') {
    $input = json_decode(file_get_contents('php://stdin'), true, flags: JSON_THROW_ON_ERROR);
    DB::select("SELECT set_config('application_name', ?, false)", [$input['connection']]);
    DB::statement("SET lock_timeout = '35s'");
    try {
        $rates->apply(rateCommand($input['id'], '  AUTOBUS  '));
        check(false, 'Competing active rate must lose');
    } catch (RateConflict $conflict) {
        echo json_encode(['existing_id' => $conflict->existingId], JSON_THROW_ON_ERROR);
    }
    exit;
}

DB::table('apollo_catalog_zones')->insert([
    'operator_id' => RATE_OPERATOR, 'id' => ZONE, 'name' => 'Synthetic rates zone', 'code' => 'RATES-ZONE', 'active' => true, 'revision' => 1,
]);
DB::table('apollo_catalog_places')->insert([
    ['operator_id' => RATE_OPERATOR, 'id' => ORIGIN, 'name' => 'Synthetic rates port', 'type' => 'seaport', 'aliases' => '[]', 'active' => true, 'revision' => 1],
    ['operator_id' => RATE_OPERATOR, 'id' => LODGING, 'name' => 'Synthetic lodging', 'type' => 'lodging', 'aliases' => '[]', 'active' => true, 'revision' => 1],
]);
DB::table('apollo_catalog_place_zones')->insert([
    'operator_id' => RATE_OPERATOR, 'place_id' => LODGING, 'zone_id' => ZONE, 'starts_on' => '2031-01-01', 'ends_on' => '2031-02-01',
]);
$catalog = $app->make(CatalogDirectory::class);
check($catalog->placeOn(RATE_OPERATOR, LODGING, '2031-01-01')['zone_id'] === ZONE, 'Dated place includes zone at start');
check($catalog->placeOn(RATE_OPERATOR, LODGING, '2031-02-01')['zone_id'] === null, 'Dated place excludes end');
check($catalog->zoneActive(RATE_OPERATOR, ZONE) && ! $catalog->zoneActive('operator-other', ZONE), 'Zone active checks operator scope');
check($catalog->placeNames(RATE_OPERATOR, [ORIGIN]) === [ORIGIN => 'Synthetic rates port'], 'Batch place names');
check($catalog->placeNames(RATE_OPERATOR, []) === [] && $catalog->zoneNames(RATE_OPERATOR, []) === [], 'Empty batch returns empty');
check($catalog->zoneNames(RATE_OPERATOR, [ZONE]) === [ZONE => 'Synthetic rates zone'], 'Batch zone names');
check($catalog->placeOn('operator-other', LODGING, '2031-01-01') === null, 'Foreign place not visible');

$creator = (int) User::withoutEvents(fn () => User::query()->forceCreate([
    'name'     => 'Synthetic rates actor', 'email' => Str::uuid().'@example.invalid',
    'password' => Hash::make(Str::random(32)), 'is_active' => true,
])->getKey());
$partners = $app->make(PartnerDirectory::class);
$profiles = $app->make(PartyStore::class);
$agency = (string) Str::uuid();
$contact = (string) Str::uuid();
$supplier = (string) Str::uuid();
$company = $partners->create(PartyKind::Agency, null, new PartnerDetails('Rates buyer fixture', null, null, null), $creator);
$person = $partners->create(PartyKind::Contact, $company->id, new PartnerDetails('Synthetic rates contact', null, null, null), $creator);
$profiles->save(RATE_OPERATOR, new PartyProfile(PartyKind::Agency, $agency, $company->id, null, true, 1, 'required', []));
$profiles->save(RATE_OPERATOR, new PartyProfile(PartyKind::Contact, $contact, $person->id, $agency, true, 1, null, []));
$profiles->save(RATE_OPERATOR, new PartyProfile(PartyKind::Supplier, $supplier, $company->id, null, true, 1, null, ['transport']));
$agencies = $app->make(AgencyDirectory::class);
check($agencies->agency(RATE_OPERATOR, $agency) === ['name' => 'Rates buyer fixture', 'available' => true, 'reference_policy' => 'required'],
    'Agency exposes minimum public data');
check($agencies->agency(RATE_OPERATOR, $supplier) === null && $agencies->agency('operator-other', $agency) === null,
    'Suppliers and foreign agencies are not exposed');
check($agencies->contactAvailable(RATE_OPERATOR, $agency, $contact), 'Current contact fits canonical agency');
check(! $agencies->contactAvailable('operator-other', $agency, $contact), 'Foreign contact unavailable');
check($agencies->agencyNames(RATE_OPERATOR, [$agency]) === [$agency => 'Rates buyer fixture'], 'Batch agency names');
check($agencies->contactNames(RATE_OPERATOR, $agency, [$contact]) === [$contact => 'Synthetic rates contact'], 'Batch contact names');

$winner = (string) Str::uuid();
$loser = (string) Str::uuid();
$connection = 'apollo-rate-fixture-'.Str::uuid();
$process = new Process([PHP_BINARY, __FILE__, 'contender'], input: json_encode([
    'id' => $loser, 'connection' => $connection,
], JSON_THROW_ON_ERROR), timeout: 55);
$command = rateCommand($winner, 'Autobús');
$competing = postgresContender($process, $connection, fn () => $rates->apply($command), 'transactionid');
check(json_decode($competing, true, flags: JSON_THROW_ON_ERROR) === ['existing_id' => $winner], 'Exclusion returns the winner ID');
check($rates->apply($command)['amount'] === '9999999999.99', 'Replay preserves amount');
$history = $rates->history($winner, 1)['data'];
check(count($history) === 1 && ! array_key_exists('fingerprint', $history[0]), 'Replay leaves one public audit event');
check(DB::table('apollo_rates_transfer_changes')->where('entity_id', $loser)->doesntExist(), 'Exclusion rolls back the losing audit too');

$option = $app->make(TransferRateOptions::class)->options(RATE_OPERATOR, new TransferRateSearch(ORIGIN, ZONE, '2031-01-01', 'shared', 10));
check(count($option) === 1 && $option[0]['id'] === $winner && $option[0]['amount'] === '9999999999.99', 'Published resolver returns exact bookable snapshot');
$dates = ['2030-12-31', '2031-06-01'];
foreach ($dates as $date) {
    check($app->make(TransferRateOptions::class)->options(RATE_OPERATOR, new TransferRateSearch(ORIGIN, ZONE, $date, 'shared', 10)) === [],
        'Out of range has no rate');
}
$adjacent = new TransferRateCommand($loser, $loser, 0, new TransferTerms(
    ORIGIN, ZONE, 'shared', 'AUTOBUS', 10, 'person', 'DOP', '0.10', '2031-06-01', null, null, true,
));
check($rates->apply($adjacent)['amount'] === '0.10' && $rates->find($loser)['amount'] === '0.10', 'Adjacent rates may touch, exact cents retrieved');
$secondOrigin = (string) Str::uuid();
$secondZone = (string) Str::uuid();
DB::table('apollo_catalog_zones')->insert([
    'operator_id' => RATE_OPERATOR, 'id' => $secondZone, 'name' => 'Alpha rates zone', 'code' => 'RATES-ALPHA', 'active' => true, 'revision' => 1,
]);
DB::table('apollo_catalog_places')->insert([
    'operator_id' => RATE_OPERATOR, 'id' => $secondOrigin, 'name' => 'Alpha rates airport', 'type' => 'airport', 'aliases' => '[]', 'active' => true, 'revision' => 1,
]);
$alphaRate = (string) Str::uuid();
$rates->apply(new TransferRateCommand($alphaRate, $alphaRate, 0, new TransferTerms(
    $secondOrigin, $secondZone, 'private', 'Minivan', 4, 'service', 'USD', '45.00', '2031-01-01', null, null, true,
)));
$alphaSecondZone = (string) Str::uuid();
$rates->apply(new TransferRateCommand($alphaSecondZone, $alphaSecondZone, 0, new TransferTerms(
    ORIGIN, $secondZone, 'private', 'Minivan', 4, 'service', 'USD', '55.00', '2031-01-01', null, null, true, false,
)));
$orderedIds = array_column($rates->list([], 1)['data'], 'id');
check($orderedIds === [$alphaRate, $alphaSecondZone, $winner, $loser], 'List orders by origin name, zone name, mode, vehicle and start date');

// Bidirectional vs one-way rates and agency special priority by direction.
$oneWayRateId = $alphaRate;
$biDirRateId = (string) Str::uuid();
$rates->apply(new TransferRateCommand($biDirRateId, $biDirRateId, 0, new TransferTerms(
    $secondOrigin, $secondZone, 'private', 'SUV Bi', 6, 'service', 'USD', '65.00', '2031-01-01', null, null, true, true,
)));
$biDirCreated = $rates->find($biDirRateId);
check($biDirCreated['applies_both_directions'] === true && $rates->find($oneWayRateId)['applies_both_directions'] === false,
    'Stored snapshot reflects applies_both_directions');
$rateOptionsResolver = $app->make(TransferRateOptions::class);
$arrivalOpts = $rateOptionsResolver->options(RATE_OPERATOR, new TransferRateSearch($secondOrigin, $secondZone, '2031-01-15', 'private', 4, null, TransferRateSearch::DIRECTION_ARRIVAL));
check(array_column($arrivalOpts, 'id') === [$oneWayRateId, $biDirRateId], 'Arrival includes both one-way and bidirectional rates');
$departureOpts = $rateOptionsResolver->options(RATE_OPERATOR, new TransferRateSearch($secondOrigin, $secondZone, '2031-01-15', 'private', 4, null, TransferRateSearch::DIRECTION_DEPARTURE));
check(array_column($departureOpts, 'id') === [$biDirRateId], 'Departure returns only bidirectional rates');

// Special agency one-way rate wins on arrival, while departure skips it and falls back to bidirectional generic rate unless special bidirectional rate exists.
$agencyOneWayId = (string) Str::uuid();
$rates->apply(new TransferRateCommand($agencyOneWayId, $agencyOneWayId, 0, new TransferTerms(
    $secondOrigin, $secondZone, 'private', 'Sedan Agency 1Way', 4, 'service', 'USD', '35.00', '2031-01-01', null, $agency, true, false,
)));
check(array_column($rateOptionsResolver->options(RATE_OPERATOR, new TransferRateSearch($secondOrigin, $secondZone, '2031-01-15', 'private', 4, $agency, TransferRateSearch::DIRECTION_ARRIVAL)), 'id') === [$agencyOneWayId],
    'Agency one-way rate overrides generic on arrival');
check(array_column($rateOptionsResolver->options(RATE_OPERATOR, new TransferRateSearch($secondOrigin, $secondZone, '2031-01-15', 'private', 4, $agency, TransferRateSearch::DIRECTION_DEPARTURE)), 'id') === [$biDirRateId],
    'Agency one-way rate does not leak into departure');

$agencyBiId = (string) Str::uuid();
$rates->apply(new TransferRateCommand($agencyBiId, $agencyBiId, 0, new TransferTerms(
    $secondOrigin, $secondZone, 'private', 'SUV Agency Bi', 6, 'service', 'USD', '58.00', '2031-01-01', null, $agency, true, true,
)));
check(array_column($rateOptionsResolver->options(RATE_OPERATOR, new TransferRateSearch($secondOrigin, $secondZone, '2031-01-15', 'private', 4, $agency, TransferRateSearch::DIRECTION_DEPARTURE)), 'id') === [$agencyBiId],
    'Agency bidirectional rate overrides generic on departure');

// Pre-migration events without applies_both_directions normalize on read and preserve legacy idempotent replay fingerprints.
$legacyId = (string) Str::uuid();
$legacyOp2 = (string) Str::uuid();
$legacyFields = [
    'origin_id' => $secondOrigin, 'zone_id' => $secondZone, 'mode' => 'private',
    'vehicle'   => 'Legacy Sedan', 'max_passengers' => 4, 'charge_unit' => 'service',
    'currency'  => 'USD', 'amount' => '40.00', 'starts_on' => '2032-01-01',
    'ends_on'   => null, 'agency_id' => null, 'active' => true,
];
$legacyAfter1 = ['id' => $legacyId, ...$legacyFields, 'revision' => 1];
$legacyAfter2 = ['id' => $legacyId, ...$legacyFields, 'amount' => '42.00', 'revision' => 2];
$legacyFingerprint1 = hash('sha256', json_encode([$legacyId, 0, $legacyFields], JSON_THROW_ON_ERROR));
$legacyFingerprint2 = hash('sha256', json_encode([$legacyId, 1, [...$legacyFields, 'amount' => '42.00']], JSON_THROW_ON_ERROR));
DB::table('apollo_rates_transfers')->insert([
    'operator_id' => RATE_OPERATOR, ...$legacyAfter2,
]);
DB::table('apollo_rates_transfer_changes')->insert([
    [
        'operator_id'   => RATE_OPERATOR, 'operation_id' => $legacyId, 'entity_id' => $legacyId,
        'actor_user_id' => 1, 'actor_membership_id' => 'a518f09e-fe26-4bd0-90a9-be1262486314',
        'fingerprint'   => $legacyFingerprint1, 'occurred_at' => '2026-12-01T00:00:00+00:00',
        'before'        => null, 'after' => json_encode($legacyAfter1, JSON_THROW_ON_ERROR),
    ],
    [
        'operator_id'   => RATE_OPERATOR, 'operation_id' => $legacyOp2, 'entity_id' => $legacyId,
        'actor_user_id' => 1, 'actor_membership_id' => 'a518f09e-fe26-4bd0-90a9-be1262486314',
        'fingerprint'   => $legacyFingerprint2, 'occurred_at' => '2026-12-02T00:00:00+00:00',
        'before'        => json_encode($legacyAfter1, JSON_THROW_ON_ERROR), 'after' => json_encode($legacyAfter2, JSON_THROW_ON_ERROR),
    ],
]);
$legacyHistory = $rates->history($legacyId, 1)['data'];
check(count($legacyHistory) === 2
    && $legacyHistory[0]['before']['applies_both_directions'] === false
    && $legacyHistory[0]['after']['applies_both_directions'] === false
    && $legacyHistory[1]['before'] === null
    && $legacyHistory[1]['after']['applies_both_directions'] === false,
    'Legacy history events normalize missing applies_both_directions to false');
$replayedLegacy = $rates->apply(new TransferRateCommand($legacyId, $legacyId, 0, new TransferTerms(
    $secondOrigin, $secondZone, 'private', 'Legacy Sedan', 4, 'service', 'USD', '40.00', '2032-01-01', null, null, true, false,
)));
check($replayedLegacy['revision'] === 1 && $replayedLegacy['applies_both_directions'] === false,
    'Legacy operation replay preserves fingerprint and normalizes response');

foreach ([
    fn () => DB::table('apollo_rates_transfer_changes')->where('entity_id', $winner)->update(['actor_user_id' => 9999]),
    fn () => DB::table('apollo_rates_transfer_changes')->where('entity_id', $winner)->delete(),
    fn () => DB::table('apollo_rates_transfers')->where('id', $winner)->delete(),
] as $statement) {
    try {
        $statement();
        check(false, 'Rates and journal must reject rewriting or deletion');
    } catch (QueryException $error) {
        check($error->getCode() === '23514', 'Append-only SQL constraint');
    }
}

// Excursion rates.
DB::table('apollo_excursions')->insert([
    'operator_id'        => RATE_OPERATOR, 'id' => EXCURSION, 'name' => 'Synthetic rated excursion', 'active' => true, 'transport_included' => false,
    'children_allowed'   => true, 'infants_allowed' => true, 'weekdays' => '[1,2,3,4,5,6,7]', 'seasons' => '[]', 'closed_dates' => '[]', 'supplier_ids' => '[]', 'revision' => 1,
]);
DB::table('apollo_excursion_shifts')->insert(array_map(static fn (string $shift, int $position): array => [
    'operator_id'    => RATE_OPERATOR, 'excursion_id' => EXCURSION, 'id' => $shift, 'position' => $position, 'name' => 'Shift '.$position,
    'departure_time' => '09:00', 'active' => true,
], [MORNING, EVENING], [1, 2]));
$winner = (string) Str::uuid();
$loser = (string) Str::uuid();
$connection = 'apollo-rate-fixture-'.Str::uuid();
$process = new Process([PHP_BINARY, __FILE__, 'excursion-contender'], input: json_encode([
    'id' => $loser, 'connection' => $connection,
], JSON_THROW_ON_ERROR), timeout: 55);
$command = new ExcursionRateCommand($winner, $winner, 0, excursionTerms());
$competing = postgresContender($process, $connection, fn () => $excursionRates->apply($command), 'transactionid');
check(json_decode($competing, true, flags: JSON_THROW_ON_ERROR) === ['existing_id' => $winner], 'Overlap on the last valid day returns the winner');
check($excursionRates->apply($command) == $excursionRates->find($winner) && count($excursionRates->history($winner, 1)['data']) === 1, 'Excursion replay adds no event');
check(DB::table('apollo_rates_excursion_changes')->where('entity_id', $loser)->doesntExist(), 'The losing excursion rate leaves no audit');

$add = function (array $changes) use ($excursionRates): string {
    $rate = (string) Str::uuid();
    $excursionRates->apply(new ExcursionRateCommand($rate, $rate, 0, excursionTerms($changes)));

    return $rate;
};
$conflicts = function (array $changes, string $existing) use ($add): void {
    try {
        $add($changes);
        check(false, 'Overlapping excursion rate must be rejected');
    } catch (RateConflict $conflict) {
        check($conflict->existingId === $existing, 'Overlap names the existing excursion rate');
    }
};
$optionIds = function (array $changes = []) use ($app): array {
    $search = [...['shift' => MORNING, 'date' => '2031-01-01', 'adults' => 2, 'children' => 0, 'infants' => 0, 'agency' => null, 'operator' => RATE_OPERATOR], ...$changes];
    $options = $app->make(ExcursionRateOptions::class)->options($search['operator'], new ExcursionRateSearch(EXCURSION, $search['shift'],
        $search['date'], $search['adults'], $search['children'], $search['infants'], $search['agency']));
    $ids = array_column($options, 'id');
    sort($ids);

    return $ids;
};
$sorted = function (string ...$ids): array {
    sort($ids);

    return $ids;
};
check($optionIds() === [$winner] && $optionIds(['date' => '2031-05-31']) === [$winner], 'Both ends of the validity period are priced');
check($optionIds(['date' => '2030-12-31']) === [] && $optionIds(['date' => '2031-06-01']) === [], 'No rate outside the validity period');
check($optionIds(['operator' => 'operator-other']) === [], 'Another operator has no rates');
$adjacent = $add(['starts' => '2031-06-01', 'ends' => null]);
check($optionIds(['date' => '2031-06-01']) === [$adjacent], 'Adjacent periods may touch');
$conflicts(['amount' => '1.00'], $winner);
$dop = $add(['currency' => 'DOP', 'amount' => '4800.00']);
check($optionIds() === $sorted($winner, $dop), 'Each currency is a separate option');
$shiftRate = $add(['shift' => EVENING, 'amount' => '95.00']);
check($optionIds(['shift' => EVENING]) === $sorted($shiftRate, $dop) && $optionIds() === $sorted($winner, $dop), 'A shift rate only replaces its own currency and shift');
$conflicts(['shift' => EVENING], $shiftRate);
$group = $add(['unit' => 'group', 'child' => null, 'max' => 4, 'amount' => '300.00', 'agency' => $agency]);
check($optionIds(['agency' => $agency, 'adults' => 3, 'infants' => 1]) === [$group], 'Agency rates replace every general rate');
check($optionIds(['agency' => $agency, 'adults' => 5]) === $sorted($winner, $dop), 'A full group falls back to general rates');
check($optionIds(['agency' => $supplier]) === $sorted($winner, $dop), 'An unknown agency only sees general rates');
$buggy = $add(['unit' => 'unit', 'child' => null, 'name' => 'Buggy', 'capacity' => 2, 'agency' => $agency]);
$conflicts(['unit' => 'unit', 'child' => null, 'name' => '  BÚGGY ', 'capacity' => 4, 'agency' => $agency], $buggy);
$van = $add(['unit' => 'unit', 'child' => null, 'name' => 'Van', 'capacity' => 8, 'agency' => $agency]);
check($optionIds(['agency' => $agency, 'adults' => 9]) === $sorted($buggy, $van), 'Units carry any number of passengers');
check(array_column($excursionRates->list(['agency_id' => $agency], 1)['data'], 'id') === [$group, $buggy, $van], 'List orders by charge unit and unit name');
check($excursionRates->list(['shift_id' => EVENING], 1)['data'][0]['id'] === $shiftRate, 'List filters by shift');

$revise = fn (int $revision, array $changes): array => $excursionRates->apply(new ExcursionRateCommand($winner, (string) Str::uuid(), $revision, excursionTerms($changes)));
check($revise(1, ['infant' => '0.00'])['revision'] === 2, 'Revision accepted');
fails(fn () => $revise(1, []), RateConflict::class);
fails(fn () => $excursionRates->find((string) Str::uuid()), RateNotFound::class);
fails(fn () => $add(['shift' => ORIGIN, 'starts' => '2040-01-01', 'ends' => null]), InvalidArgumentException::class);
fails(fn () => $add(['excursion' => ORIGIN]), InvalidArgumentException::class);
DB::table('apollo_excursions')->where('operator_id', RATE_OPERATOR)->update(['active' => false]);
check($optionIds() === [], 'An inactive excursion has no rates');
fails(fn () => $revise(2, []), InvalidArgumentException::class);
check($revise(2, ['active' => false])['active'] === false, 'A rate of an inactive excursion can be withdrawn');
DB::table('apollo_excursions')->where('operator_id', RATE_OPERATOR)->update(['active' => true]);
check($optionIds() === [$dop], 'A withdrawn rate is not offered');
$eveningGroup = $add(['shift' => EVENING, 'unit' => 'group', 'child' => null, 'max' => 4, 'starts' => '2033-01-01', 'ends' => null]);
check($optionIds(['shift' => EVENING, 'date' => '2033-01-01']) === $sorted($adjacent, $eveningGroup), 'A shift rate keeps general rates of another charge unit');
$eveningPerson = $add(['shift' => EVENING, 'starts' => '2033-01-01', 'ends' => null]);
check($optionIds(['shift' => EVENING, 'date' => '2033-01-01']) === $sorted($eveningPerson, $eveningGroup), 'A shift rate hides general rates of its charge unit');
$unitIn2033 = fn (string $name, ?string $shift = null): string => $add(['shift' => $shift, 'unit' => 'unit', 'child' => null, 'name' => $name, 'capacity' => 2, 'starts' => '2033-01-01', 'ends' => null]);
[$generalBuggy, $generalVan, $eveningBuggy] = [$unitIn2033('Buggy'), $unitIn2033('Van'), $unitIn2033(' BÚGGY ', EVENING)];
check($optionIds(['shift' => EVENING, 'date' => '2033-01-01']) === $sorted($eveningPerson, $eveningGroup, $eveningBuggy, $generalVan), 'A shift rate only hides general rates of the same normalized unit name');
check($optionIds(['date' => '2033-01-01']) === $sorted($adjacent, $generalBuggy, $generalVan), 'Another shift keeps its general unit rates');
$quoted = fn (?int $units): array => array_column($app->make(ExcursionRateOptions::class)->options(RATE_OPERATOR,
    new ExcursionRateSearch(EXCURSION, MORNING, '2033-01-01', 3, 0, 0, null, $units)), 'quote', 'id');
foreach ([[null, 2, '160.00'], [1, 2, '160.00'], [3, 3, '240.00']] as [$units, $charged, $total]) {
    $quote = $quoted($units);
    check([$quote[$generalBuggy]['lines'][0]['quantity'], $quote[$generalBuggy]['total']] === [$charged, $total] && $quote[$adjacent]['total'] === '240.00',
        'Requested units only raise unit rates above their minimum');
}
check(! array_key_exists('normalized_unit_name', $app->make(ExcursionRateOptions::class)->options(RATE_OPERATOR, new ExcursionRateSearch(EXCURSION, MORNING, '2033-01-01', 1, 0, 0))[0]),
    'Options do not expose the normalized unit name');
DB::table('apollo_excursion_shifts')->where('operator_id', RATE_OPERATOR)->where('id', EVENING)->update(['active' => false]);
check($optionIds(['shift' => EVENING]) === [], 'An inactive shift has no rates');

foreach ([
    '23514' => [
        fn () => DB::table('apollo_rates_excursion_changes')->where('entity_id', $winner)->update(['actor_user_id' => 9999]),
        fn () => DB::table('apollo_rates_excursion_changes')->where('entity_id', $winner)->delete(),
        fn () => DB::table('apollo_rates_excursions')->where('id', $winner)->delete(),
        fn () => DB::table('apollo_rates_excursions')->where('id', $winner)->update(['max_passengers' => 4]),
        fn () => DB::table('apollo_rates_excursions')->where('id', $group)->update(['child_amount' => '0.00']),
        fn () => DB::table('apollo_rates_transfers')->where('id', $alphaRate)->update(['child_amount' => '0.00']),
    ],
    'P0001' => array_map(static fn (string $file): Closure => static function () use ($file, $root): void {
        (require $root.'/modules/Apollo/Rates/database/migrations/'.$file)->down();
    }, ['2026_12_25_000002_create_apollo_excursion_rates.php', '2026_12_25_000001_add_age_amounts_to_apollo_rates_transfers.php']),
] as $code => $statements) {
    if ($code === 'P0001') {
        $aged = (string) Str::uuid();
        $rates->apply(new TransferRateCommand($aged, $aged, 0, new TransferTerms(
            $secondOrigin, $secondZone, 'shared', 'Aged coach', 40, 'person', 'USD', '20.00', '2031-01-01', null, null, true, false, '10.00', '0.00',
        ), true));
    }
    foreach ($statements as $statement) {
        try {
            DB::transaction($statement);
            check(false, 'Guarded change must be rejected');
        } catch (QueryException $error) {
            check($error->getCode() === (string) $code, 'Guarded change is rejected by PostgreSQL');
        }
    }
}
// Without recorded data both migrations roll back and apply again.
DB::beginTransaction();
foreach (['transfer' => 'transfers', 'excursion' => 'excursions'] as $kind => $table) {
    foreach (['apollo_rates_'.$kind.'_changes', 'apollo_rates_'.$table] as $name) {
        DB::statement('ALTER TABLE '.$name.' DISABLE TRIGGER USER');
        DB::table($name)->delete();
        DB::statement('ALTER TABLE '.$name.' ENABLE TRIGGER USER');
    }
}
$migrations = array_map(static fn (string $file): object => require $root.'/modules/Apollo/Rates/database/migrations/'.$file,
    ['2026_12_25_000001_add_age_amounts_to_apollo_rates_transfers.php', '2026_12_25_000002_create_apollo_excursion_rates.php']);
$migrations[1]->down();
$migrations[0]->down();
check(! Schema::hasTable('apollo_rates_excursions') && ! Schema::hasColumn('apollo_rates_transfers', 'child_amount'), 'Empty rates can be rolled back');
$migrations[0]->up();
$migrations[1]->up();
check(Schema::hasTable('apollo_rates_excursion_changes') && Schema::hasColumn('apollo_rates_transfers', 'infant_amount'), 'Rolled back migrations apply again');
DB::rollBack();
require __DIR__.'/suppliers.php';
echo "Apollo excursion rates PostgreSQL constraints, precedence, audit and guarded rollback verified\n";
echo "Apollo transfer rates PostgreSQL constraints, audit and exclusion verified\n";
