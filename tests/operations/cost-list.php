<?php

declare(strict_types=1);

// What the cost list says of each service. Loaded by integration.php after costs.php, whose suppliers and helpers it uses.

use Apollo\Operations\Domain\ServiceCost;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

$labels = static fn (array $row): array => array_map(static fn (string $key): ?string => $row[$key] ?? null,
    ['code' => 'code', 'origin' => 'origin_name', 'destination' => 'destination_name', 'excursion' => 'excursion_name', 'shift' => 'shift_name']);
$codeOf = static fn (string $reservation): string => $reservations->find($reservation)['code'];

// 20a. Every service without an amount, of the three statuses, across pages and never one that already has it.
$slow = $carrier('Costo Lista');
$unpricedServices = [];
foreach ([20, 20, 11] as $batch => $size) {
    foreach ($servicesOf($book((string) Str::uuid(), 0, array_map(static fn (int $minute): array => ['at' => sprintf('2032-01-2%dT09:%02d:00-04:00', $batch, $minute)], range(0, $size - 1)))) as $service) {
        $give($service, $slow, reason: 'Traslado urgente');
        $unpricedServices[] = $service;
    }
}
$slowRate = $agree($slow, ['child' => null]);
$settledId = (string) Str::uuid();
[$settled] = $servicesOf($book($settledId, 0, [['at' => '2032-01-20T08:00:00-04:00']]));
$give($settled, $slow);
[$childless] = $servicesOf($book((string) Str::uuid(), 0, [['at' => '2032-01-21T08:00:00-04:00']], 2, 1));
$give($childless, $slow);
$agree($slow, ['vehicle' => 'Autobús']);
[$undecided] = $servicesOf($book((string) Str::uuid(), 0, [['at' => '2032-01-22T08:00:00-04:00']]));
$give($undecided, $slow);
$expected = [...$unpricedServices, $childless, $undecided];
sort($expected);
$listCosts = static fn (array $statuses, int $page = 1, ?string $supplier = null): array => $costs->list('2032-01-20', '2032-01-22', $supplier ?? $slow, $statuses, $page);
[$pageOne, $pageTwo] = [$listCosts(ServiceCost::UNRESOLVED), $listCosts(ServiceCost::UNRESOLVED, 2)];
$unresolved = [...$pageOne['data'], ...$pageTwo['data']];
$found = array_column($unresolved, 'service_id');
sort($found);
check([count($pageOne['data']), $pageOne['has_more'], count($pageTwo['data']), $pageTwo['has_more']] === [50, true, 3, false] && $found === $expected
    && array_count_values(array_map(static fn (array $row): string => $row['cost']['status'], $unresolved)) == ['none' => 51, 'rule_pending' => 1, 'ambiguous' => 1], 'Unresolved costs are complete across pages');
$dates = array_column($unresolved, 'service_date');
$ordered = $dates;
sort($ordered);
check($dates === $ordered && $listCosts(ServiceCost::UNRESOLVED, 3)['data'] === [], 'Pages keep the order by date');
check(array_column($listCosts([ServiceCost::AGREED])['data'], 'service_id') === [$settled] && array_column($listCosts([ServiceCost::AMBIGUOUS])['data'], 'service_id') === [$undecided]
    && count($listCosts(ServiceCost::OWED, 2)['data']) === 4, 'Each status can still be listed on its own');

// 20b. A transfer, an excursion and an unplanned service are named as in the service list, with nothing about who travels.
[$transferRow] = $listCosts([ServiceCost::AGREED])['data'];
check($labels($transferRow) === ['code' => $codeOf($settledId), 'origin' => 'Ops Airport One', 'destination' => 'Ops Hotel', 'excursion' => null, 'shift' => null], 'A transfer says its route');
$shown = array_column($costs->list('2032-01-28', '2032-01-28', null, ServiceCost::OWED, 1)['data'], null, 'service_id');
$rideView = $operations->findService($rideService);
check($labels($shown[$rideService]) === ['code' => $codeOf($ride), 'origin' => null, 'destination' => null, 'excursion' => $rideView['excursion_name'], 'shift' => $rideView['shift_name']],
    'An excursion says its name and shift');
check($labels($shown[$walkIn['id']]) === ['code' => null, 'origin' => 'Ops Airport One', 'destination' => 'Ops Hotel', 'excursion' => null, 'shift' => null], 'Without a reservation there is no code, only the declared route');
check(array_keys($shown[$rideService]) === ['service_id', 'type', 'reservation_id', 'route_id', 'branch_id', 'supplier_id', 'service_date', 'execution_status', 'withdrawn', 'cost',
    'code', 'origin_name', 'destination_name', 'excursion_name', 'shift_name', 'supplier_name'], 'A row has no other field');
$written = json_encode([$shown, $unresolved], JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);
foreach (['Titular', 'Pasajera', '809-555', 'Agencia Que Dice', 'Lobby'] as $private) {
    check(! str_contains($written, $private), 'The cost list never says who travels');
}
check(array_keys($supplied->byIds(OPS_OPERATOR, null, [$settled])[0]) === array_keys($performed[$departure]), 'Finance still reads the contract without names');

// 20c. A full page takes as many queries as one row, and the names outlive what they name.
$queries = static function (callable $read): int {
    DB::flushQueryLog();
    DB::enableQueryLog();
    $read();
    DB::disableQueryLog();

    return count(DB::getQueryLog());
};
check($queries(fn () => $listCosts(ServiceCost::UNRESOLVED)) === $queries(fn () => $listCosts([ServiceCost::AGREED])), 'Names are read in batches');
DB::beginTransaction();
foreach (['apollo_catalog_places', 'apollo_excursions', 'apollo_parties_profiles'] as $table) {
    check(DB::table($table)->where('operator_id', OPS_OPERATOR)->update(['active' => false]) > 0, 'There is something to deactivate');
}
check($listCosts([ServiceCost::AGREED])['data'] === [$transferRow]
    && array_column($costs->list('2032-01-28', '2032-01-28', null, ServiceCost::OWED, 1)['data'], null, 'service_id') === $shown, 'Deactivated places, excursions and suppliers keep their names');
DB::rollBack();

// 20d. A branch sees neither the costs nor the names of another one.
$capabilitiesRef->branch = 'branch-cost';
check($listCosts(ServiceCost::UNRESOLVED)['data'] === [] && array_column($costs->list('2032-01-28', '2032-01-28', null, ServiceCost::OWED, 1)['data'], 'service_id') === [$ofBranch], 'Another branch lists nothing of these');
$capabilitiesRef->branch = null;
