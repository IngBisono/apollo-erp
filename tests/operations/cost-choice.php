<?php

declare(strict_types=1);

// Costs chosen by hand and units sold. Loaded by integration.php after costs.php, whose suppliers and helpers it uses.

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Operations\Application\OperationConflict;
use Apollo\Operations\Application\OperationNotFound;
use Apollo\Operations\Domain\AssignmentInput;
use Apollo\Rates\Application\ExcursionRateCommand;
use Apollo\Rates\Application\ExcursionRates;
use Apollo\Rates\Application\SupplierRateCommand;
use Apollo\Rates\Domain\ExcursionTerms;
use Apollo\Rates\Domain\SupplierTerms;
use Apollo\Reservations\Application\ReservationCommand;
use Apollo\Reservations\Domain\ExcursionReservationInput;
use Apollo\Reservations\Domain\RateChoice;
use Apollo\Reservations\Domain\ReservationHeaderInput;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Symfony\Component\Process\Process;

// 19a. Among several fitting rates somebody chooses one, once, and only one that fits.
[$doubtful] = $servicesOf($book((string) Str::uuid(), 0, [['at' => '2032-01-25T09:00:00-04:00']]));
fails(fn () => $costs->options($doubtful), OperationConflict::class);
$give($doubtful, $third);
$options = $costs->options($doubtful);
$offered = array_column($options['rates'], 'rate_id');
sort($offered);
$both = [$minivan, $bus];
sort($both);
check($options['revision'] === 1 && $offered === $both, 'The options are the rates that fit');
$missionBefore = $operations->findService($doubtful);
$choice = (string) Str::uuid();
$connection = 'apollo-ops-choice-'.Str::uuid();
$late = new Process([PHP_BINARY, __DIR__.'/integration.php', 'cost-contender'], input: json_encode([
    'service_id' => $doubtful, 'operation_id' => (string) Str::uuid(), 'expected_revision' => 1, 'rate_id' => $minivan, 'connection' => $connection,
], JSON_THROW_ON_ERROR), timeout: 55);
$chosen = null;
$refused = postgresContender($late, $connection, function () use (&$chosen, $costs, $doubtful, $choice, $bus): void {
    $chosen = $costs->choose($doubtful, $choice, 1, $bus, null);
}, 'transactionid');
check(json_decode($refused, true, flags: JSON_THROW_ON_ERROR) === ['error' => 'conflict'] && [$chosen['status'], $chosen['amount'], $chosen['revision'], $chosen['chosen'], $chosen['actor_name']]
    === ['agreed', '150.00', 2, true, 'Ops Integration Actor'] && $brief($doubtful) === [['agreed', '150.00', 1], ['ambiguous', null, null]], 'One of two simultaneous choices is recorded');
check($costs->choose($doubtful, $choice, 1, $bus, null) === $chosen && count($entries($doubtful)) === 2, 'A retried choice returns what it recorded');
fails(fn () => $costs->choose($doubtful, $choice, 1, $minivan, null), OperationConflict::class);
fails(fn () => $costs->choose($doubtful, (string) Str::uuid(), 1, $minivan, 'Otro vehículo'), OperationConflict::class);
fails(fn () => $costs->choose($doubtful, (string) Str::uuid(), 2, $minivan, null), InvalidArgumentException::class);
fails(fn () => $costs->choose($doubtful, (string) Str::uuid(), 2, $rate, 'Tarifa ajena'), InvalidArgumentException::class);
$given = $operations->findService($doubtful);
check([$given['revision'], $given['planning_status'], $given['execution_status'], $given['assignment']] === [$missionBefore['revision'], $missionBefore['planning_status'],
    $missionBefore['execution_status'], $missionBefore['assignment']], 'Choosing a cost touches neither the assignment nor the status');
fails(fn () => $operations->assign($given['mission_id'], $choice, $given['revision'], AssignmentInput::supplier($third, null, null), null), OperationConflict::class);
$give($doubtful, $third);
check(count($entries($doubtful)) === 2, 'Assigning the same supplier again keeps the chosen cost');

// 19b. A completed service can still take its rate, and replacing an amount leaves its reason and what there was.
$running = $operations->findService($doubtful);
$running = $operations->transition($running['mission_id'], (string) Str::uuid(), $running['revision'], 'in_progress', null);
$completed = $operations->transition($running['mission_id'], (string) Str::uuid(), $running['revision'], 'completed', null);
$replaced = $costs->choose($doubtful, (string) Str::uuid(), 2, $minivan, 'Fue en minivan');
check($replaced['reason'] === 'Fue en minivan' && array_column($entries($doubtful), 'amount') === ['90.00', '150.00', null]
    && $operations->findService($doubtful)['execution_status'] === 'completed' && $operations->findService($doubtful)['revision'] === $completed['revision'],
    'A completed service changes its cost with a reason and keeps the earlier one');
check($supplied->byIds(OPS_OPERATOR, null, [$doubtful])[0]['cost']['amount'] === '90.00', 'Finance reads the chosen cost');
$legacyChoice = $costs->options($legacy);
check($legacyChoice['revision'] === 0 && $costs->choose($legacy, (string) Str::uuid(), 0, $rate, null)['revision'] === 1, 'A service assigned before costs existed can take its rate');

// 19c. Only operations.costs chooses, within its operator and branch.
$capabilitiesRef->capabilities = ['operations.view', 'operations.dispatch', 'operations.transition', 'finance.payable'];
fails(fn () => $costs->options($doubtful), AccessDenied::class);
fails(fn () => $costs->choose($doubtful, (string) Str::uuid(), 3, $bus, 'Sin permiso'), AccessDenied::class);
$capabilitiesRef->capabilities = null;
$capabilitiesRef->branch = 'branch-cost';
fails(fn () => $costs->options($doubtful), OperationNotFound::class);
fails(fn () => $costs->choose($doubtful, (string) Str::uuid(), 3, $bus, 'Otra sucursal'), OperationNotFound::class);
$capabilitiesRef->branch = null;

// 19d. The supplier performs the units sold of its same unit. Selling another number commits another cost without touching the mission.
$saleRate = (string) Str::uuid();
$app->make(ExcursionRates::class)->apply(new ExcursionRateCommand($saleRate, $saleRate, 0, new ExcursionTerms(
    $excursionBId, null, null, 'unit', 'USD', '777.77', null, null, null, 'Buggy', 2, '2032-01-01', null, true,
)));
$unitCost = (string) Str::uuid();
$excursionCosts->apply(new SupplierRateCommand($unitCost, $unitCost, 0, new SupplierTerms($excSupplierOther, new ExcursionTerms(
    $excursionBId, null, null, 'unit', 'USD', '20.00', null, null, null, 'BUGGY', 2, '2032-01-01', null, true,
))));
$ride = (string) Str::uuid();
$sell = static fn (int $revision, ?int $units): array => $reservations->apply(new ReservationCommand(
    $ride, $revision === 0 ? $ride : (string) Str::uuid(), $revision,
    new ReservationHeaderInput('Titular Buggy', null, '809-555-0177', 2, 0, 0, [], 'es', null, null, 'office', null, null, null, false, null), [],
    new ExcursionReservationInput($excursionBId, '2032-01-28', $excursionBShiftId, OPS_LODGING, $excSupplierOther, true, '08:15', 'Lobby', null, RateChoice::authorized($saleRate, 1, $units)),
));
$sell(0, 3);
$rideService = (string) DB::table('apollo_operations_services')->where('operator_id', OPS_OPERATOR)->where('reservation_id', $ride)->value('id');
$rideBefore = $operations->findService($rideService);
$sources = static fn (): array => array_map(static fn (array $entry): array => [$entry['amount'], $entry['quantity_source'], $entry['chosen']], $entries($rideService));
check($sources() === [['60.00', 'sold', false]] && ! str_contains(json_encode($entries($rideService), JSON_THROW_ON_ERROR), '777.77'), 'The units sold decide the cost, never the sale price');
$sell(1, 4);
check($sources() === [['80.00', 'sold', false], ['60.00', 'sold', false]] && $entries($rideService)[0]['actor_name'] === 'Ops Integration Actor'
    && $operations->findService($rideService)['revision'] === $rideBefore['revision'], 'Another number of units commits another cost and leaves the mission as it was');
$sell(2, 4);
check(count($sources()) === 2, 'An edit that sells the same units commits nothing');

// 19e. A second request for the very same choice is not another cost.
$sameOperation = (string) Str::uuid();
$sameChoice = $costs->choose($doubtful, $sameOperation, 3, $minivan, 'Sigue la misma tarifa');
check($sameChoice === $replaced && count($entries($doubtful)) === 3, 'Repeating the chosen rate returns its entry without another revision');
$agree($third, ['unit' => 'service', 'amount' => '92.00', 'child' => null], $minivan, 1);
$revised = $costs->choose($doubtful, (string) Str::uuid(), 3, $minivan, 'Importe revisado');
check([$revised['revision'], $revised['rate_revision'], $revised['amount']] === [4, 2, '92.00'], 'A new revision of the chosen rate is a different cost');
check($costs->choose($doubtful, $sameOperation, 3, $minivan, 'Sigue la misma tarifa') === $replaced
    && count($entries($doubtful)) === 4, 'A retry of the repeat still returns the earlier entry');
fails(fn () => $costs->choose($doubtful, $sameOperation, 4, $bus, 'Otra tarifa'), OperationConflict::class);

// 19f. A manual choice survives successive changes to the service only while that rate still fits.
$carCompany = $carrier('Costo por pasajero');
$car = $agree($carCompany, ['max' => 3]);
$coach = $agree($carCompany, ['vehicle' => 'Autobús', 'amount' => '15.00']);
$journey = (string) Str::uuid();
$outbound = $book($journey, 0, [['at' => '2032-01-23T09:00:00-04:00']]);
[$carService] = $servicesOf($outbound);
$give($carService, $carCompany);
$originalChoice = (string) Str::uuid();
$original = $costs->choose($carService, $originalChoice, 1, $car, null);
$later = $route($outbound, 0, '2032-01-24T09:00:00-04:00');
$book($journey, 1, [$later], 3);
$afterChange = $entries($carService);
check($afterChange[0]['rate_id'] === $car && $afterChange[0]['amount'] === '30.00' && $afterChange[0]['service_date'] === '2032-01-24'
    && $afterChange[1] === $original && $original['amount'] === '20.00', 'The chosen rate is quoted again for the new date and passengers, keeping the earlier cost');
check($costs->choose($carService, (string) Str::uuid(), 3, $car, null) === $afterChange[0], 'The recalculation already carries the choice');
$return = [...$later, 'origin' => OPS_LODGING, 'destination' => OPS_AIRPORT];
$book($journey, 2, [$return], 2);
check($brief($carService) === [['agreed', '20.00', 1], ['agreed', '30.00', 1], ['agreed', '20.00', 1], ['ambiguous', null, null]]
    && $entries($carService)[0]['rate_id'] === $car, 'The bidirectional choice is still in force on the return route');
$book($journey, 3, [$return], 4);
check($entries($carService)[0]['amount'] === null && array_column($costs->options($carService)['rates'], 'rate_id') === [$coach],
    'Exceeding the chosen capacity leaves the cost unresolved, even with a single alternative');
check($costs->choose($carService, $originalChoice, 1, $car, null) === $original && count($entries($carService)) === 5, 'An old retry returns the original cost after later changes');

try {
    DB::table('apollo_operations_cost_repeats')->delete();
    check(false, 'Cost requests are append-only');
} catch (QueryException $error) {
    check($error->getCode() === '23514', 'Cost requests refuse changes');
}
try {
    $retainedCostsMigration->down();
    check(false, 'Rollback must preserve retained and repeated choices');
} catch (QueryException $error) {
    check(str_contains($error->getMessage(), 'Cannot roll back retained or repeated service cost choices'), 'Retained choice rollback explains its refusal');
}
try {
    $chosenCostsMigration->down();
    check(false, 'Rollback must reject chosen costs');
} catch (QueryException $error) {
    check(str_contains($error->getMessage(), 'Cannot roll back chosen service costs'), 'Choice rollback explains its refusal');
}
