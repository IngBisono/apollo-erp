<?php

declare(strict_types=1);

// Supplier rates. Loaded by integration.php once the sale rates and their catalog exist.

use Apollo\Parties\Domain\PartnerDetails;
use Apollo\Parties\Domain\PartyKind;
use Apollo\Parties\Domain\PartyProfile;
use Apollo\Rates\Application\RateConflict;
use Apollo\Rates\Application\RateNotFound;
use Apollo\Rates\Application\SupplierExcursionRates;
use Apollo\Rates\Application\SupplierRateCommand;
use Apollo\Rates\Application\SupplierTransferRates;
use Apollo\Rates\Contracts\ExcursionRateOptions;
use Apollo\Rates\Contracts\ExcursionRateSearch;
use Apollo\Rates\Contracts\SupplierCosts;
use Apollo\Rates\Contracts\SupplierExcursionSearch;
use Apollo\Rates\Contracts\SupplierTransferSearch;
use Apollo\Rates\Domain\SupplierTerms;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Symfony\Component\Process\Process;

$supplierNumber = 0;
$newSupplier = function (array $services, string $operator = RATE_OPERATOR) use ($partners, $profiles, $creator, &$supplierNumber): string {
    $partner = $partners->create(PartyKind::Supplier, null, new PartnerDetails('Synthetic rated supplier '.++$supplierNumber, null, null, null), $creator);
    $id = (string) Str::uuid();
    $profiles->save($operator, new PartyProfile(PartyKind::Supplier, $id, $partner->id, null, true, 1, null, $services));

    return $id;
};
$carrier = $newSupplier(['transport']);
$rival = $newSupplier(['transport']);
$guide = $newSupplier(['excursion']);
$costs = $app->make(SupplierCosts::class);
$transferCosts = $app->make(SupplierTransferRates::class);
$excursionCosts = $app->make(SupplierExcursionRates::class);
DB::table('apollo_excursion_shifts')->where('operator_id', RATE_OPERATOR)->update(['active' => true]);

// Two agreements for the same supplier, service and dates cannot both win.
$winner = (string) Str::uuid();
$loser = (string) Str::uuid();
$connection = 'apollo-rate-fixture-'.Str::uuid();
$process = new Process([PHP_BINARY, __DIR__.'/integration.php', 'supplier-contender'], input: json_encode([
    'id' => $loser, 'supplier' => $carrier, 'connection' => $connection,
], JSON_THROW_ON_ERROR), timeout: 55);
$command = supplierTransferCommand($winner, $carrier);
$competing = postgresContender($process, $connection, fn () => $transferCosts->apply($command), 'transactionid');
check(json_decode($competing, true, flags: JSON_THROW_ON_ERROR) === ['existing_id' => $winner], 'A simultaneous overlap in another currency names the winner');
check(DB::table('apollo_rates_supplier_transfer_changes')->where('entity_id', $loser)->doesntExist(), 'The losing supplier rate leaves no audit');
check($transferCosts->apply($command) == $transferCosts->find($winner) && count($transferCosts->history($winner, 1)['data']) === 1, 'Supplier replay adds no event');
fails(fn () => $transferCosts->apply(supplierTransferCommand($winner, $carrier, ['amount' => '26.00'])), RateConflict::class);
fails(fn () => $transferCosts->find((string) Str::uuid()), RateNotFound::class);

$agree = function (string $supplier, array $changes = []) use ($transferCosts): string {
    $id = (string) Str::uuid();
    $transferCosts->apply(supplierTransferCommand($id, $supplier, $changes));

    return $id;
};
$ask = fn (string $supplier, array $changes = []): array => $costs->transfer($changes['operator'] ?? RATE_OPERATOR, new SupplierTransferSearch(
    $supplier, ORIGIN, ZONE, $changes['date'] ?? '2031-01-01', 'shared', $changes['adults'] ?? 2, $changes['children'] ?? 0, $changes['infants'] ?? 0, $changes['direction'] ?? 'arrival'));
$none = ['status' => 'none', 'rates' => []];
$answer = $ask($carrier, ['children' => 1]);
check($answer['status'] === 'agreed' && count($answer['rates']) === 1 && $answer['rates'][0]['id'] === $winner && $answer['rates'][0]['revision'] === 1
    && $answer['rates'][0]['currency'] === 'DOP' && $answer['rates'][0]['quote']['total'] === '62.50', 'The agreed rate answers with its revision and breakdown');
$pending = $ask($carrier, ['infants' => 1]);
check($pending['status'] === 'agreed' && $pending['rates'][0]['quote']['total'] === null && $pending['rates'][0]['quote']['total_status'] === 'rule_pending', 'An undeclared age amount is never estimated');
foreach (['no rate of another supplier' => [$rival, []], 'nothing before it starts' => [$carrier, ['date' => '2030-12-31']], 'nothing once it ends' => [$carrier, ['date' => '2031-06-01']],
    'nothing above its capacity'        => [$carrier, ['adults' => 11]], 'nothing the other way' => [$carrier, ['direction' => 'departure']], 'nothing for another operator' => [$carrier, ['operator' => 'operator-rate-other']]] as $case => [$supplier, $changes]) {
    check($ask($supplier, $changes) === $none, 'A cost has '.$case);
}
$rivalRate = $agree($rival, ['both' => true, 'amount' => '30.00', 'currency' => 'USD']);
check($ask($rival, ['direction' => 'departure'])['rates'][0]['id'] === $rivalRate && $ask($carrier)['rates'][0]['id'] === $winner, 'Each supplier keeps its own price');
$next = $agree($carrier, ['starts' => '2031-06-01', 'ends' => null, 'amount' => '27.00']);
check($ask($carrier, ['date' => '2031-06-01'])['rates'][0]['id'] === $next, 'Adjacent supplier rates may touch');
$minivan = $agree($carrier, ['vehicle' => 'Minivan', 'amount' => '35.00']);
$several = $ask($carrier);
check($several['status'] === 'ambiguous' && array_column($several['rates'], 'id') === [$winner, $minivan], 'Several vehicles fit: every rate is returned and none is chosen');
check(array_column($transferCosts->list(['supplier_id' => $carrier, 'valid_on' => '2031-01-01', 'active' => 'true'], 1)['data'], 'id') === [$winner, $minivan], 'List filters by supplier and date');

// Agreeing again creates a revision; the previous price stays in the history.
$revise = fn (string $id, int $revision, string $supplier, array $changes): array => $transferCosts->apply(supplierTransferCommand($id, $supplier, $changes, $revision));
check($revise($minivan, 1, $carrier, ['vehicle' => 'Minivan', 'amount' => '36.00'])['revision'] === 2, 'A supplier rate is revised');
fails(fn () => $revise($minivan, 1, $carrier, ['vehicle' => 'Minivan', 'amount' => '37.00']), RateConflict::class);
$history = $transferCosts->history($minivan, 1)['data'];
check([$history[0]['before']['amount'], $history[0]['after']['amount'], $history[0]['after']['supplier_id']] === ['35.00', '36.00', $carrier], 'Supplier history keeps every price');
check($revise($minivan, 2, $carrier, ['vehicle' => 'Minivan', 'active' => false])['active'] === false && $ask($carrier)['status'] === 'agreed', 'A withdrawn rate no longer competes');

// Only a current supplier of the service agrees prices.
foreach (['unknown' => (string) Str::uuid(), 'of another service' => $guide, 'of another operator' => $newSupplier(['transport'], 'operator-rate-other'), 'that is an agency' => $agency] as $case => $supplier) {
    fails(fn () => $agree($supplier), InvalidArgumentException::class);
}
DB::table('apollo_parties_profiles')->where('operator_id', RATE_OPERATOR)->where('id', $carrier)->update(['active' => false]);
fails(fn () => $agree($carrier, ['starts' => '2040-01-01', 'ends' => null, 'vehicle' => 'Late van']), InvalidArgumentException::class);
fails(fn () => $revise($winner, 1, $carrier, ['amount' => '99.00']), InvalidArgumentException::class);
check($ask($carrier)['rates'][0]['id'] === $winner && $transferCosts->find($winner)['active'] === true, 'The rates of a deactivated supplier are kept and still answer');
DB::table('apollo_catalog_zones')->where('operator_id', RATE_OPERATOR)->where('id', ZONE)->update(['active' => false]);
check($ask($carrier)['status'] === 'agreed', 'A service already sold keeps its agreed cost when its zone is deactivated');
check($revise($next, 1, $carrier, ['starts' => '2031-06-01', 'ends' => null, 'amount' => '27.00', 'active' => false])['active'] === false, 'A rate can be withdrawn after its supplier and zone');
DB::table('apollo_catalog_zones')->where('operator_id', RATE_OPERATOR)->where('id', ZONE)->update(['active' => true]);
DB::table('apollo_parties_profiles')->where('operator_id', RATE_OPERATOR)->where('id', $carrier)->update(['active' => true]);

// Excursions follow the shift rule of the sale rates.
$sales = fn (): array => $app->make(ExcursionRateOptions::class)->options(RATE_OPERATOR, new ExcursionRateSearch(EXCURSION, EVENING, '2031-01-01', 2, 1, 0));
$salesBefore = $sales();
$agreeExcursion = function (array $changes = [], ?string $supplier = null) use ($excursionCosts, $guide): string {
    $id = (string) Str::uuid();
    $excursionCosts->apply(new SupplierRateCommand($id, $id, 0, new SupplierTerms($supplier ?? $guide, excursionTerms(['amount' => '31.00', 'child' => '15.00', ...$changes]))));

    return $id;
};
$askExcursion = fn (string $shift, array $changes = []): array => $costs->excursion(RATE_OPERATOR, new SupplierExcursionSearch(
    $changes['supplier'] ?? $guide, EXCURSION, $shift, $changes['date'] ?? '2031-01-01', 2, 1, 0, $changes['units'] ?? null, isset($changes['units']) ? $changes['unit'] ?? 'Buggy' : null));
check($askExcursion(MORNING) === $none, 'An excursion without an agreed rate says so');
$allShifts = $agreeExcursion();
check($askExcursion(MORNING)['rates'][0]['quote']['total'] === '77.00', 'The excursion cost is broken down by age');
$evening = $agreeExcursion(['shift' => EVENING, 'amount' => '40.00']);
check(array_column($askExcursion(EVENING)['rates'], 'id') === [$evening] && array_column($askExcursion(MORNING)['rates'], 'id') === [$allShifts], 'A shift agreement replaces the general one');
fails(fn () => $agreeExcursion(['currency' => 'DOP']), RateConflict::class);
$buggy = $agreeExcursion(['unit' => 'unit', 'child' => null, 'name' => 'Buggy', 'capacity' => 2, 'amount' => '20.00']);
check($askExcursion(MORNING)['status'] === 'ambiguous' && array_column($askExcursion(MORNING)['rates'], 'id') === [$allShifts, $buggy], 'Two charge units fit: the sale rule does not decide');
$byUnits = static fn (array $changes): array => array_map(static fn (array $rate): array => [$rate['quote']['total'], $rate['quantity_source']], $askExcursion(MORNING, $changes)['rates']);
check($byUnits([]) === [['77.00', null], ['40.00', 'minimum']] && $byUnits(['units' => 3, 'unit' => 'BUGGY ']) === [['77.00', null], ['60.00', 'sold']]
    && $byUnits(['units' => 1])[1] === ['40.00', 'minimum'] && $byUnits(['units' => 3, 'unit' => 'Cuatrimoto'])[1] === ['40.00', 'minimum'], 'Units sold only price the rate of the same unit');
check(array_column(array_column($askExcursion(MORNING, ['units' => 3])['rates'], 'quote'), 'total') === ['77.00', '60.00'], 'Requested units price the unit rate');
fails(fn () => $agreeExcursion([], $carrier), InvalidArgumentException::class);
check($sales() == $salesBefore, 'Supplier rates never reach the sale options');

foreach ([
    '23514' => [
        fn () => DB::table('apollo_rates_supplier_transfer_changes')->where('entity_id', $winner)->update(['actor_user_id' => 9999]),
        fn () => DB::table('apollo_rates_supplier_excursion_changes')->where('entity_id', $evening)->delete(),
        fn () => DB::table('apollo_rates_supplier_transfers')->where('id', $winner)->delete(),
        fn () => DB::table('apollo_rates_supplier_excursions')->where('id', $evening)->delete(),
        fn () => DB::table('apollo_rates_supplier_transfers')->where('id', $winner)->update(['currency' => 'EUR']),
        fn () => DB::table('apollo_rates_supplier_excursions')->where('id', $evening)->update(['max_passengers' => 4]),
    ],
    'P0001' => [fn () => (require $root.'/modules/Apollo/Rates/database/migrations/2026_12_30_000001_create_apollo_supplier_rates.php')->down()],
] as $code => $statements) {
    foreach ($statements as $statement) {
        try {
            DB::transaction($statement);
            check(false, 'Guarded supplier rate change must be rejected');
        } catch (QueryException $error) {
            check($error->getCode() === (string) $code, 'Guarded supplier rate change is rejected by PostgreSQL');
        }
    }
}
DB::beginTransaction();
foreach (['transfer', 'excursion'] as $kind) {
    foreach (['_changes', 's'] as $suffix) {
        $name = 'apollo_rates_supplier_'.$kind.$suffix;
        DB::statement('ALTER TABLE '.$name.' DISABLE TRIGGER USER');
        DB::table($name)->delete();
        DB::statement('ALTER TABLE '.$name.' ENABLE TRIGGER USER');
    }
}
$migration = require $root.'/modules/Apollo/Rates/database/migrations/2026_12_30_000001_create_apollo_supplier_rates.php';
$migration->down();
check(! Schema::hasTable('apollo_rates_supplier_transfers'), 'Empty supplier rates can be rolled back');
$migration->up();
check(Schema::hasTable('apollo_rates_supplier_excursion_changes'), 'The rolled back migration applies again');
DB::rollBack();
echo "Apollo supplier rates PostgreSQL overlap, contract, retention and guarded rollback verified\n";
