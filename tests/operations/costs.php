<?php

declare(strict_types=1);

// Committed cost of supplier services. Loaded by integration.php once reservations, excursions and suppliers exist.

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Operations\Application\OperationConflict;
use Apollo\Operations\Application\OperationNotFound;
use Apollo\Operations\Application\ServiceCosts;
use Apollo\Operations\Contracts\SupplierServices;
use Apollo\Operations\Domain\AssignmentInput;
use Apollo\Operations\Domain\ServiceCost;
use Apollo\Parties\Application\PartyCommand;
use Apollo\Parties\Domain\PartnerDetails;
use Apollo\Parties\Domain\PartyKind;
use Apollo\Rates\Application\SupplierExcursionRates;
use Apollo\Rates\Application\SupplierRateCommand;
use Apollo\Rates\Application\SupplierTransferRates;
use Apollo\Rates\Domain\ExcursionTerms;
use Apollo\Rates\Domain\SupplierTerms;
use Apollo\Rates\Domain\TransferTerms;
use Apollo\Reservations\Application\ReservationCommand;
use Apollo\Reservations\Domain\RateChoice;
use Apollo\Reservations\Domain\ReservationHeaderInput;
use Apollo\Reservations\Domain\ReservationRouteInput;
use Apollo\Reservations\Domain\ReservationStatus;
use Apollo\Reservations\Domain\ReservationText;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Symfony\Component\Process\Process;

$costs = $app->make(ServiceCosts::class);
$supplied = $app->make(SupplierServices::class);
$transferCosts = $app->make(SupplierTransferRates::class);
$excursionCosts = $app->make(SupplierExcursionRates::class);
$carrier = static function (string $name) use ($parties): string {
    $id = (string) Str::uuid();
    $parties->apply(new PartyCommand(PartyKind::Supplier, null, $id, $id, 0, true, null, ['transport'], null, new PartnerDetails($name, null, null, null), null));

    return $id;
};
$agree = static function (string $supplier, array $changes = [], ?string $id = null, int $revision = 0) use ($transferCosts): string {
    $terms = [...['vehicle' => 'Minivan', 'unit' => 'person', 'amount' => '10.00', 'child' => '5.00', 'max' => 20], ...$changes];
    $id ??= (string) Str::uuid();
    $transferCosts->apply(new SupplierRateCommand($id, $revision === 0 ? $id : (string) Str::uuid(), $revision, new SupplierTerms($supplier, new TransferTerms(
        OPS_AIRPORT, OPS_ZONE, 'private', $terms['vehicle'], $terms['max'], $terms['unit'], 'DOP', $terms['amount'], '2032-01-01', '2032-02-01', null, true, true, $terms['child'], null,
    ))));

    return $id;
};
$book = static function (string $id, int $revision, array $routes, int $adults = 2, int $children = 0, int $infants = 0) use ($reservations): array {
    return $reservations->apply(new ReservationCommand(
        $id, $revision === 0 ? $id : (string) Str::uuid(), $revision,
        new ReservationHeaderInput('Titular Costo', null, '809-555-0199', $adults, $children, $infants, [], 'es', null, null, 'office', null, null, null, false, null),
        array_map(static fn (array $route): ReservationRouteInput => new ReservationRouteInput(
            $route['origin'] ?? OPS_AIRPORT, $route['destination'] ?? OPS_LODGING, ReservationText::parseInstant($route['at']), 'private', null,
            // The suite only sells the arrival; the way back and a route between ports have no rate to choose.
            ($route['origin'] ?? OPS_AIRPORT) === OPS_AIRPORT && ($route['destination'] ?? OPS_LODGING) === OPS_LODGING ? RateChoice::authorized(OPS_RATE, 1) : RateChoice::pending(),
            $route['id'] ?? null), $routes),
    ));
};
$servicesOf = static fn (array $reservation): array => array_map(static fn (array $route): string => (string) DB::table('apollo_operations_services')
    ->where('operator_id', OPS_OPERATOR)->where('route_id', $route['id'])->value('id'), $reservation['routes']);
$give = static function (string $service, ?string $supplier, ?string $operation = null, ?string $reason = null) use ($operations): array {
    $view = $operations->findService($service);

    return $operations->assign($view['mission_id'], $operation ?? (string) Str::uuid(), $view['revision'],
        $supplier === null ? AssignmentInput::clear() : AssignmentInput::supplier($supplier, null, null), $reason);
};
$entries = static fn (string $service): array => $costs->history($service, 1)['data'];
$brief = static fn (string $service): array => array_map(static fn (array $entry): array => [$entry['status'], $entry['amount'], $entry['rate_revision']], $entries($service));

// 18a. One cost per route; each assignment records its rate, revision, breakdown, date and author in the same transaction.
$first = $carrier('Costo Uno');
$rate = $agree($first);
$bookingId = (string) Str::uuid();
$booking = $book($bookingId, 0, [['at' => '2032-01-28T09:00:00-04:00'], ['origin' => OPS_LODGING, 'destination' => OPS_AIRPORT, 'at' => '2032-01-30T09:00:00-04:00']], 2, 1);
[$arrival, $departure] = $servicesOf($booking);
check($entries($arrival) === [], 'A service without supplier has no cost');
$assignment = (string) Str::uuid();
$assigned = $give($arrival, $first, $assignment);
$give($departure, $first);
$entry = $entries($arrival)[0];
check($brief($arrival) === [['agreed', '25.00', 1]] && $brief($departure) === [['agreed', '25.00', 1]] && $entry['rate_id'] === $rate
    && $entry['currency'] === 'DOP' && $entry['service_date'] === '2032-01-28' && $entry['supplier_name'] === 'Costo Uno' && $entry['actor_name'] === 'Ops Integration Actor'
    && array_column($entry['lines'], 'subtotal') === ['20.00', '5.00'] && $entry['revision'] === 1, 'Each route commits its own cost with rate, revision and breakdown');
check($operations->assign($assigned['mission_id'], $assignment, 1, AssignmentInput::supplier($first, null, null), null)['revision'] === $assigned['revision']
    && count($entries($arrival)) === 1, 'A retried assignment commits nothing else');
fails(fn () => $operations->assign($assigned['mission_id'], (string) Str::uuid(), 1, AssignmentInput::supplier($first, null, null), null), OperationConflict::class);

// 18b. A later revision of the rate, a new driver or a change that no rate depends on leave the commitment as it was.
$agree($first, ['amount' => '12.00'], $rate, 1);
$give($arrival, $first);
$route = static fn (array $booking, int $index, string $at): array => ['id' => $booking['routes'][$index]['id'], 'origin' => $booking['routes'][$index]['origin_id'],
    'destination'                                                           => $booking['routes'][$index]['destination_id'], 'at' => $at];
$booking = $book($bookingId, 1, [$route($booking, 0, '2032-01-28T10:00:00-04:00'), $route($booking, 1, '2032-01-30T09:00:00-04:00')], 2, 1);
check($brief($arrival) === [['agreed', '25.00', 1]], 'Neither a revised rate, a repeated assignment nor another hour change a commitment');

// 18c. Passengers, date and supplier commit another cost with the rate then in force, and the earlier one stays.
$booking = $book($bookingId, 2, [$route($booking, 0, '2032-01-28T10:00:00-04:00'), $route($booking, 1, '2032-01-30T09:00:00-04:00')], 3, 1);
check($brief($arrival) === [['agreed', '41.00', 2], ['agreed', '25.00', 1]] && count($entries($departure)) === 2, 'New passengers commit a new cost in every route');
$booking = $book($bookingId, 3, [$route($booking, 0, '2032-01-29T10:00:00-04:00'), $route($booking, 1, '2032-01-30T09:00:00-04:00')], 3, 1);
check(array_column($entries($arrival), 'service_date') === ['2032-01-29', '2032-01-28', '2032-01-28'] && count($entries($departure)) === 2, 'A new date only reaches its own route');
$second = $carrier('Costo Dos');
fails(fn () => $give($arrival, $second), OperationConflict::class);
check(count($entries($arrival)) === 3 && $operations->findService($arrival)['assignment']['supplier_id'] === $first, 'Missing reason rolls back the assignment and cost');
$unpriced = $give($arrival, $second, reason: 'Transporte urgente');
check($entries($arrival)[0]['reason'] === 'Transporte urgente' && $entries($arrival)[0]['actor_name'] === 'Ops Integration Actor', 'The cost history explains the assignment');
check($unpriced['planning_status'] === 'assigned' && $brief($arrival)[0] === ['none', null, null] && $entries($arrival)[0]['supplier_name'] === 'Costo Dos'
    && count($entries($arrival)) === 4, 'A supplier without an agreed rate is assigned and the cost says so');
$give($arrival, $second);
check(count($entries($arrival)) === 4, 'Looking again without finding a rate adds nothing');
$agree($second, ['child' => null]);
$give($arrival, $second);
check($brief($arrival)[0] === ['rule_pending', null, 1], 'Assigning again finds the rate agreed meanwhile, which does not price a child');
$third = $carrier('Costo Tres');
[$minivan, $bus] = [$agree($third, ['unit' => 'service', 'amount' => '90.00', 'child' => null]), $agree($third, ['vehicle' => 'Autobús', 'unit' => 'service', 'amount' => '150.00', 'child' => null])];
$give($arrival, $third);
$ambiguous = $entries($arrival)[0];
$candidates = array_column($ambiguous['candidates'], 'amount', 'rate_id');
check($ambiguous['status'] === 'ambiguous' && $ambiguous['amount'] === null && $ambiguous['rate_id'] === null
    && count($candidates) === 2 && $candidates[$minivan] === '90.00' && $candidates[$bus] === '150.00', 'Several fitting rates are all listed and none is chosen');

// 18d. Own fleet owes nothing, and leaving a supplier closes its cost without erasing it.
$view = $operations->findService($arrival);
$operations->assign($view['mission_id'], (string) Str::uuid(), $view['revision'], opsSpareFleet(), null);
$released = count($entries($arrival));
check($brief($arrival)[0] === ['released', null, null] && $entries($arrival)[0]['supplier_id'] === null && $released === 7, 'Own fleet releases the supplier cost');
$ownId = (string) Str::uuid();
[$own] = $servicesOf($book($ownId, 0, [['at' => '2032-01-28T12:00:00-04:00']]));
$ownView = $operations->findService($own);
$operations->assign($ownView['mission_id'], (string) Str::uuid(), 1, opsSpareFleet(), null);
$give($own, null);
check($entries($own) === [], 'Own fleet never generates a supplier cost');
$interport = (string) Str::uuid();
[$portToPort] = $servicesOf($book($interport, 0, [['destination' => OPS_AIRPORT_B, 'at' => '2032-01-28T12:00:00-04:00']]));
$give($portToPort, $first, reason: 'Traslado entre puertos');
check($brief($portToPort) === [['none', null, null]], 'A route between ports has no agreed rate to look for');

// 18e. Excursions commit one cost, also when Reservations proposes the supplier, and release it when they are withdrawn.
$excursionRate = (string) Str::uuid();
$excursionCosts->apply(new SupplierRateCommand($excursionRate, $excursionRate, 0, new SupplierTerms($excSupplierA, new ExcursionTerms(
    $excursionAId, null, null, 'person', 'USD', '30.00', '15.00', null, null, null, null, '2032-01-01', null, true,
))));
$tripId = (string) Str::uuid();
$reservations->apply($excResCmd($tripId, 0, '2032-01-28', supplier: $excSupplierA));
$trip = (string) DB::table('apollo_operations_services')->where('operator_id', OPS_OPERATOR)->where('reservation_id', $tripId)->value('id');
check($brief($trip) === [['agreed', '60.00', 1]] && $entries($trip)[0]['currency'] === 'USD', 'An excursion born with its supplier commits one cost');
$reservations->apply($excResCmd($tripId, 1, '2032-01-28', supplier: $excSupplierA, pickupTime: '08:20'));
check(count($entries($trip)) === 1, 'Another pickup keeps the excursion cost');
$reservations->apply($excResCmd($tripId, 2, '2032-01-28', supplier: $excSupplierA, adults: 3));
$setStatus($tripId, 3, ReservationStatus::Cancelled);
check($brief($trip) === [['released', null, null], ['agreed', '90.00', 1], ['agreed', '60.00', 1]], 'Cancelling releases the cost and keeps its history');

// 18f. An unplanned service costs what was declared until a route regularizes it.
$clockRef->now = new DateTimeImmutable('2032-01-28T12:00:00-04:00');
$walkIn = $declare(['scheduledAt' => '2032-01-28T12:30:00-04:00', 'adults' => 4]);
$give($walkIn['id'], $first);
check($brief($walkIn['id']) === [['agreed', '48.00', 2]], 'An unplanned service commits the cost of what was declared');
$linkedId = (string) Str::uuid();
$linkedBooking = $book($linkedId, 0, [['at' => '2032-01-28T13:00:00-04:00']], 5);
$regularized = $regularize($walkIn, 'regularized', $linkedBooking['routes'][0]['id']);
check($brief($walkIn['id'])[0] === ['agreed', '60.00', 2] && $entries($servicesOf($linkedBooking)[0]) === [], 'Its reservation then decides the cost, only once');
$regularize($regularized, 'investigating');
check($brief($walkIn['id']) === [['agreed', '48.00', 2], ['agreed', '60.00', 2], ['agreed', '48.00', 2]], 'Undoing the link returns to what was declared');

// 18g. An assignment and a revision of its rate at the same time: whatever was agreed when assigning is what is owed.
$raced = $servicesOf($book((string) Str::uuid(), 0, [['at' => '2032-01-31T09:00:00-04:00'], ['at' => '2032-01-31T10:00:00-04:00']]));
$missionOf = static fn (string $service): string => $operations->findService($service)['mission_id'];
$assigning = static fn (string $service, string $supplier, string $connection, bool $wins): Process => new Process([PHP_BINARY, __DIR__.'/integration.php', 'assign-contender'], input: json_encode([
    'mission_id'  => $missionOf($service), 'operation_id' => (string) Str::uuid(), 'expected_revision' => 1, 'connection' => $connection,
    'supplier_id' => $supplier, 'wins' => $wins,
], JSON_THROW_ON_ERROR), timeout: 55);
DB::transaction(function () use ($agree, $first, $rate, $assigning, $raced): void {
    $agree($first, ['amount' => '99.00'], $rate, 2);
    $assigning($raced[0], $first, 'apollo-ops-cost-'.Str::uuid(), true)->mustRun();
});
check($brief($raced[0]) === [['agreed', '24.00', 2]], 'An assignment does not wait for a rate being revised nor sees it half done');
$give($raced[1], $first);
check($brief($raced[1]) === [['agreed', '198.00', 3]] && $brief($raced[0]) === [['agreed', '24.00', 2]], 'Only later assignments take the revised rate');
$contested = $servicesOf($book((string) Str::uuid(), 0, [['at' => '2032-01-31T11:00:00-04:00']]))[0];
$connection = 'apollo-ops-cost-'.Str::uuid();
$lost = postgresContender($assigning($contested, $second, $connection, false), $connection, fn () => $give($contested, $first), 'transactionid');
check(json_decode($lost, true, flags: JSON_THROW_ON_ERROR) === ['error' => 'conflict'] && array_column($entries($contested), 'supplier_name') === ['Costo Uno'], 'The assignment that loses commits no cost');

// 18h. What Finance reads: status and cost of each supplier service, by period and by id, within the operator and branch.
$pendingReview = $operations->findService($departure);
$reviewed = $operations->reviewRoute($pendingReview['mission_id'], (string) Str::uuid(), $pendingReview['revision'], 'Confirmado');
$started = $operations->transition($reviewed['mission_id'], (string) Str::uuid(), $reviewed['revision'], 'in_progress', null);
$operations->transition($reviewed['mission_id'], (string) Str::uuid(), $started['revision'], 'completed', null);
$performed = array_column($supplied->inPeriod(OPS_OPERATOR, null, '2032-01-28', '2032-01-30', $first), null, 'service_id');
$expected = [$departure, $portToPort, $walkIn['id']];
sort($expected);
$found = array_keys($performed);
sort($found);
check($found === $expected && $performed[$departure]['execution_status'] === 'completed' && $performed[$departure]['service_date'] === '2032-01-30'
    && $performed[$departure]['cost']['amount'] === '41.00' && $performed[$departure]['cost']['rate_revision'] === 2 && $performed[$departure]['reservation_id'] === $bookingId
    && $performed[$portToPort]['cost']['unrated_reason'] === 'Traslado entre puertos' && $performed[$portToPort]['cost']['status'] === 'none' && $performed[$walkIn['id']]['reservation_id'] === null, 'Finance reads each supplier service with its status and committed cost');
check(array_keys($performed[$departure]) === ['service_id', 'type', 'reservation_id', 'route_id', 'branch_id', 'supplier_id', 'service_date', 'execution_status', 'withdrawn', 'cost'],
    'The contract carries no customer data');
$byId = array_column($supplied->byIds(OPS_OPERATOR, null, [$departure, $trip, $arrival, (string) Str::uuid()]), null, 'service_id');
check(count($byId) === 3 && $byId[$departure] === $performed[$departure] && $byId[$trip]['withdrawn'] && $byId[$trip]['cost'] === null
    && $byId[$arrival]['supplier_id'] === null && $byId[$arrival]['cost'] === null && ! $byId[$arrival]['withdrawn'], 'By id, services without supplier or withdrawn owe nothing');
check($supplied->inPeriod('operator-other', null, '2032-01-01', '2032-02-01') === [] && $supplied->byIds('operator-other', null, [$departure]) === [], 'Costs are isolated by operator');
fails(fn () => $supplied->byIds(OPS_OPERATOR, null, [$departure, 'not-an-id,{}']), InvalidArgumentException::class);
$capabilitiesRef->branch = 'branch-cost';
[$ofBranch] = $servicesOf($book((string) Str::uuid(), 0, [['at' => '2032-01-28T09:00:00-04:00']]));
$give($ofBranch, $first);
check(array_column($costs->list('2032-01-28', '2032-01-30', null, ServiceCost::OWED, 1)['data'], 'service_id') === [$ofBranch], 'A branch only lists its own costs');
fails(fn () => $costs->history($departure, 1), OperationNotFound::class);
$capabilitiesRef->branch = null;
$without = $costs->list('2032-01-28', '2032-01-30', $first, ['none'], 1);
check(array_column($without['data'], 'service_id') === [$portToPort] && $without['data'][0]['supplier_name'] === 'Costo Uno' && ! $without['has_more'], 'Services without an agreed rate can be listed');
foreach ([['2032-01-30', '2032-01-28'], ['2032-01-01', '2032-04-02'], ['2032-02-30', '2032-03-01']] as [$from, $to]) {
    fails(fn () => $costs->list($from, $to, null, ServiceCost::OWED, 1), InvalidArgumentException::class);
}
$capabilitiesRef->capabilities = ['operations.view', 'operations.dispatch', 'operations.transition', 'finance.payable'];
fails(fn () => $costs->list('2032-01-28', '2032-01-30', null, ServiceCost::OWED, 1), AccessDenied::class);
fails(fn () => $costs->history($departure, 1), AccessDenied::class);
$capabilitiesRef->capabilities = null;

// 18i. A service assigned before costs existed is still owed; the history cannot be rewritten nor silently dropped.
[$legacy] = $servicesOf($book((string) Str::uuid(), 0, [['at' => '2032-01-26T09:00:00-04:00']]));
DB::table('apollo_operations_missions')->where('operator_id', OPS_OPERATOR)->where('id', $missionOf($legacy))
    ->update(['planning_status' => 'assigned', 'assignment_kind' => 'supplier', 'supplier_id' => $first]);
$old = $supplied->inPeriod(OPS_OPERATOR, null, '2032-01-26', '2032-01-26', $first);
check(array_column($old, 'service_id') === [$legacy] && $old[0]['cost']['status'] === 'none' && $old[0]['cost']['revision'] === null
    && array_column($costs->list('2032-01-26', '2032-01-26', $first, ServiceCost::OWED, 1)['data'], 'service_id') === [$legacy]
    && ! in_array($legacy, array_column($supplied->inPeriod(OPS_OPERATOR, null, '2032-01-27', '2032-01-31', $first), 'service_id'), true)
    && ! in_array($legacy, array_column($costs->list('2032-01-27', '2032-01-31', $first, ServiceCost::OWED, 1)['data'], 'service_id'), true), 'An earlier assignment appears on its date without a cost');
foreach ([fn () => DB::table('apollo_operations_service_costs')->update(['amount' => 1]), fn () => DB::table('apollo_operations_service_costs')->delete()] as $rewrite) {
    try {
        $rewrite();
        check(false, 'Committed costs are append-only');
    } catch (QueryException $error) {
        check($error->getCode() === '23514', 'Committed costs refuse changes');
    }
}
try {
    $serviceCostsMigration->down();
    check(false, 'Rollback must reject committed costs');
} catch (QueryException $error) {
    check(str_contains($error->getMessage(), 'Cannot roll back operations service costs'), 'Cost rollback explains its refusal');
}
