<?php

declare(strict_types=1);

use Apollo\Parties\Domain\PartnerDetails;
use Apollo\Parties\Domain\PartyKind;
use Apollo\Parties\Domain\PartyProfile;
use Apollo\Reservations\Domain\CalendarRange;
use Apollo\Reservations\Domain\ReservationSearch;
use Apollo\Reservations\Domain\SearchCriterion;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

// Calendar and search at a realistic volume (APOLLO-045). Required by integration.php, whose services it shares.
// Everything lives under its own operator inside one transaction, so other modules never see it.

const VOLUME_OPERATOR = 'operator-res-volume';
const VOLUME_HISTORY = 10000;
const VOLUME_MONTH_PER_DAY = 40;
const VOLUME_BUSY_DAY = '2031-06-15';
const VOLUME_BUSY_SERVICES = 500;
const VOLUME_BUSY_CANCELLED = 20;
// Queries of one calendar month, one day page and one search page per criterion. They may only change on purpose, never with the volume.
const VOLUME_MONTH_QUERIES = 1;
const VOLUME_DAY_QUERIES = 4;
const VOLUME_SEARCH_QUERIES = [
    'code'               => 7,
    'holder'             => 7,
    'origin'             => 7,
    'destination'        => 7,
    'origin_destination' => 8,
    'agency'             => 7,
    'agency_reference'   => 6,
    'sales_contact'      => 9,
];

$volumeId = static fn (string $name): string => (string) preg_replace('/^(.{8})(.{4})(.{4})(.{4})(.{12})$/', '$1-$2-$3-$4-$5', md5('volume-'.$name));
$volumeSeedStarted = hrtime(true);
DB::beginTransaction();
$reservationAccess->operator = VOLUME_OPERATOR;

$airport = $volumeId('airport');
$originNeedle = $volumeId('origin-needle');
$destinationNeedle = $volumeId('destination-needle');
$hotels = array_map(static fn (int $n): string => $volumeId('hotel-'.$n), range(0, 39));
$place = static fn (string $id, string $name, string $type): array => [
    'operator_id' => VOLUME_OPERATOR, 'id' => $id, 'name' => $name, 'type' => $type, 'aliases' => '[]', 'active' => true, 'revision' => 1,
];
DB::table('apollo_catalog_places')->insert([
    $place($airport, 'Aeropuerto Volumen', 'airport'),
    $place($originNeedle, 'Cayo Agujero', 'point_of_interest'),
    $place($destinationNeedle, 'Muelle Faro', 'seaport'),
    ...array_map(static fn (int $n): array => $place($hotels[$n], 'Hotel Volumen '.$n, 'lodging'), array_keys($hotels)),
]);

$agencies = $contacts = [];
foreach (['Mayorista Horizonte' => 'Yocasta Marimón', 'Agencia Lote Dos' => 'Contacto Lote Dos', 'Agencia Lote Tres' => 'Contacto Lote Tres'] as $agencyName => $contactName) {
    $agencyPartner = $partners->create(PartyKind::Agency, null, new PartnerDetails($agencyName, null, null, null), $repA);
    $contactPartner = $partners->create(PartyKind::Contact, $agencyPartner->id, new PartnerDetails($contactName, null, null, null), $repA);
    $partyStore->save(VOLUME_OPERATOR, new PartyProfile(PartyKind::Agency, $agencies[] = (string) Str::uuid(), $agencyPartner->id, null, true, 1, 'optional', []));
    $partyStore->save(VOLUME_OPERATOR, new PartyProfile(PartyKind::Contact, $contacts[] = (string) Str::uuid(), $contactPartner->id, end($agencies), true, 1, null, []));
}
$sellerNeedle = $createUser('Eliezer Marimón');
$sellerOther = $createUser('Vendedora Lote');

// One reservation is one service: 10,000 of history over two years, a loaded month and one day of 500 (plus cancelled ones).
$dates = [];
for ($n = 1; $n <= VOLUME_HISTORY; $n++) {
    $dates[] = (new DateTimeImmutable('2029-01-01'))->modify('+'.($n % 730).' days')->format('Y-m-d');
}
foreach (range(1, 30) as $day) {
    $date = sprintf('2031-06-%02d', $day);
    if ($date !== VOLUME_BUSY_DAY) {
        array_push($dates, ...array_fill(0, VOLUME_MONTH_PER_DAY, $date));
    }
}
$busyFrom = count($dates);
array_push($dates, ...array_fill(0, VOLUME_BUSY_SERVICES + VOLUME_BUSY_CANCELLED, VOLUME_BUSY_DAY));

$seed = [];
// In foreign key order, written every thousand reservations so the fixture stays within PHP's memory limit.
$rows = array_fill_keys(['apollo_reservations', 'apollo_reservation_routes', 'apollo_reservation_excursions', 'apollo_reservation_changes',
    'apollo_operations_services', 'apollo_operations_missions', 'apollo_operations_mission_services'], []);
// One JSON parameter per table and batch: binding every value separately took several seconds more.
$writeRows = static function () use (&$rows): void {
    foreach ($rows as $table => $batch) {
        if ($batch !== []) {
            $columns = implode(', ', array_keys($batch[0]));
            DB::insert("INSERT INTO $table ($columns) SELECT $columns FROM json_populate_recordset(NULL::$table, ?)", [json_encode($batch, JSON_THROW_ON_ERROR)]);
        }
        $rows[$table] = [];
    }
};
foreach ($dates as $index => $date) {
    $n = $index + 1;
    $id = $volumeId('reservation-'.$n);
    $routeId = $volumeId('route-'.$n);
    $type = $n % 10 < 7 ? 'transfer' : 'excursion';
    $busy = $index - $busyFrom;
    $status = match (true) {
        $busy >= VOLUME_BUSY_SERVICES => 'cancelled',
        $n % 25 === 3                 => 'suspended',
        $busy < 0 && $n % 25 === 4    => 'cancelled',
        default                       => 'active',
    };
    $branch = ['branch-a', 'branch-b', 'branch-c'][$n % 3];
    $minute = 300 + ($n * 37) % 1080;
    $time = sprintf('%02d:%02d', intdiv($minute, 60), $minute % 60);
    $code = sprintf('R-%06d', $n);
    $source = [0 => 'agency', 1 => 'representative'][$n % 5] ?? 'office';
    $needleAgency = $source === 'agency' && $n % 245 === 0;
    $agency = $source === 'agency' ? $agencies[$needleAgency ? 0 : 1 + $n % 2] : null;
    $contact = $source === 'agency' ? $contacts[$needleAgency ? 0 : 1 + $n % 2] : null;
    $reference = $source === 'agency' ? ($n % 385 === 0 ? 'NDL-' : 'TKT-').$n : null;
    $seller = $source === 'representative' ? ($n % 200 === 1 ? $sellerNeedle : $sellerOther) : null;
    $holder = $n % 307 === 0 ? 'Zoraida Quintanilla '.$n : 'Titular Volumen '.$n;
    $both = $n % 299 === 5;
    $origin = $both || $n % 233 === 1 ? $originNeedle : $airport;
    $destination = $both || $n % 211 === 2 ? $destinationNeedle : $hotels[$n % count($hotels)];
    $seed[] = [
        'id'          => $id, 'code' => $code, 'date' => $date, 'time' => $time, 'type' => $type, 'status' => $status, 'branch' => $branch,
        'holder'      => $holder, 'agency' => $agency, 'contact' => $contact, 'reference' => $reference, 'seller' => $seller,
        'origin'      => $type === 'transfer' ? $origin : null,
        'destination' => $type === 'transfer' ? $destination : null,
    ];

    $rows['apollo_reservations'][] = [
        'operator_id'            => VOLUME_OPERATOR, 'id' => $id, 'branch_id' => $branch, 'code' => $code, 'type' => $type, 'holder_name' => $holder,
        'email'                  => null, 'phone' => '8095550100', 'adults' => 2, 'children' => 0, 'infants' => 0, 'source' => $source,
        'agency_id'              => $agency, 'contact_id' => $contact, 'agency_reference' => $reference, 'representative_user_id' => $seller,
        'revision'               => $status === 'active' ? 1 : 2, 'status' => $status,
        'status_reason'          => $status === 'cancelled' ? 'Synthetic cancellation' : null,
    ];
    $snapshot = ['status' => 'active', 'revision' => 1];
    if ($type === 'transfer') {
        $scheduled = $date.'T'.$time.':00-04:00';
        $leg = ['id'    => $routeId, 'origin_id' => $origin, 'destination_id' => $destination, 'kind' => 'arrival', 'mode' => $n % 4 === 0 ? 'shared' : 'private',
            'lead_name' => null, 'scheduled_at' => $scheduled, 'business_date' => $date];
        $snapshot['routes'] = [$leg];
        $rows['apollo_reservation_routes'][] = [
            ...$leg, 'operator_id' => VOLUME_OPERATOR, 'reservation_id' => $id, 'position' => 1, 'rate_status' => 'pending', 'total_status' => 'rate_pending',
        ];
    } else {
        $excursion = [
            'excursion_id' => $volumeId('excursion'), 'excursion_name' => 'Excursión Volumen', 'service_date' => $date,
            'shift_id'     => $volumeId('shift'), 'shift_name' => 'Turno', 'shift_time' => $time,
        ];
        $snapshot['excursion'] = [...$excursion, 'pickup' => ['time' => null, 'location' => null]];
        $rows['apollo_reservation_excursions'][] = [
            ...$excursion, 'operator_id' => VOLUME_OPERATOR, 'reservation_id' => $id,
            'pickup_time_overridden'     => false, 'pickup_location_overridden' => false,
        ];
    }
    $change = static fn (int $revision, ?array $before, array $after): array => [
        'operator_id'         => VOLUME_OPERATOR, 'operation_id' => $volumeId('change-'.$n.'-'.$revision), 'entity_id' => $id, 'actor_user_id' => 1,
        'actor_membership_id' => $volumeId('membership'), 'fingerprint' => hash('sha256', $id.$revision),
        'before'              => $before, 'after' => $after, 'occurred_at' => '2028-12-01T12:00:00-04:00',
    ];
    $rows['apollo_reservation_changes'][] = $change(1, null, $snapshot);
    if ($status !== 'active') {
        $rows['apollo_reservation_changes'][] = $change(2, $snapshot, [...$snapshot, 'status' => $status, 'revision' => 2]);
    }
    $rows['apollo_operations_services'][] = [
        'operator_id'  => VOLUME_OPERATOR, 'id' => $routeId, 'route_id' => $type === 'transfer' ? $routeId : null, 'reservation_id' => $id,
        'branch_id'    => $branch, 'service_type' => $type,
    ];
    $rows['apollo_operations_missions'][] = [
        'operator_id' => VOLUME_OPERATOR, 'id' => $routeId, 'branch_id' => $branch, 'planning_status' => 'unassigned', 'execution_status' => 'pending',
        'revision'    => 1, 'service_type' => $type,
    ];
    $rows['apollo_operations_mission_services'][] = ['operator_id' => VOLUME_OPERATOR, 'mission_id' => $routeId, 'service_id' => $routeId, 'position' => 1];
    if (count($rows['apollo_reservations']) === 1000) {
        $writeRows();
    }
}
$writeRows();
// Without statistics the planner would choose plans that production never sees.
foreach (array_keys($rows) as $table) {
    DB::statement('ANALYZE '.$table);
}
DB::table('apollo_reservation_sequences')->insert(['operator_id' => VOLUME_OPERATOR, 'last_number' => count($seed)]);
$volumeSeeded = (int) ((hrtime(true) - $volumeSeedStarted) / 1e6);

$volumeMeasure = static function (callable $work): array {
    DB::flushQueryLog();
    DB::enableQueryLog();
    $started = hrtime(true);
    $result = $work();
    $elapsed = (int) ((hrtime(true) - $started) / 1e6);
    $queries = count(DB::getQueryLog());
    DB::disableQueryLog();

    return ['result' => $result, 'queries' => $queries, 'ms' => $elapsed];
};
$allPages = static function (callable $page) use ($volumeMeasure): array {
    $rows = $measures = [];
    for ($number = 1; ; $number++) {
        $measure = $volumeMeasure(static fn (): array => $page($number));
        $measures[] = $measure;
        array_push($rows, ...$measure['result']['data']);
        if (! $measure['result']['has_more']) {
            return ['rows' => $rows, 'queries' => array_column($measures, 'queries'), 'ms' => max(array_column($measures, 'ms')), 'pages' => $number];
        }
    }
};

// The month: each figure is the number of rows its day shows, over every page.
$june = new CalendarRange('2031-06-01', '2031-06-30');
$monthMeasure = $volumeMeasure(static fn (): array => $calendar->summary($june));
check($monthMeasure['queries'] === VOLUME_MONTH_QUERIES, 'A loaded month costs the same queries');
$inJune = array_filter($seed, static fn (array $service): bool => str_starts_with($service['date'], '2031-06-') && $service['status'] !== 'cancelled');
$byDate = [];
foreach ($inJune as $service) {
    $byDate[$service['date']][] = $service;
}
$dayMs = 0;
foreach ($monthMeasure['result']['data'] as $figures) {
    $day = $allPages(static fn (int $page): array => $calendar->day($figures['date'], false, $page));
    $shown = ['transfers' => 0, 'excursions' => 0, 'suspended' => 0];
    foreach ($day['rows'] as $row) {
        $shown[$row['status'] === 'suspended' ? 'suspended' : $row['type'].'s']++;
    }
    check(['date' => $figures['date'], ...$shown] === $figures, 'Month figures match the rows of the day: '.$figures['date']);
    $expected = $byDate[$figures['date']];
    usort($expected, static fn (array $a, array $b): int => [$a['time'], $a['code']] <=> [$b['time'], $b['code']]);
    check(array_column($day['rows'], 'reservation_id') === array_column($expected, 'id'), 'Day pages neither repeat nor lose rows: '.$figures['date']);
    check($day['queries'] === array_fill(0, $day['pages'], VOLUME_DAY_QUERIES), 'Every day page costs the same queries: '.$figures['date']);
    if ($figures['date'] === VOLUME_BUSY_DAY) {
        check(count($day['rows']) === VOLUME_BUSY_SERVICES && $day['pages'] === 20 && $shown['transfers'] > 0 && $shown['excursions'] > 0 && $shown['suspended'] > 0,
            'The busy day mixes 500 transfers and excursions');
        check(array_unique(array_column(array_column($day['rows'], 'operational'), 'mission')) === ['open'], 'Every service shows its mission');
        $dayMs = $day['ms'];
    }
}
$withCancelled = $allPages(static fn (int $page): array => $calendar->day(VOLUME_BUSY_DAY, true, $page));
check(count(array_unique(array_column($withCancelled['rows'], 'reservation_id'))) === VOLUME_BUSY_SERVICES + VOLUME_BUSY_CANCELLED,
    'Cancelled services of the busy day appear on request');

// Branches split the month without overlap.
$branchTotals = [];
foreach (['branch-a', 'branch-b', 'branch-c'] as $branch) {
    $reservationAccess->branch = $branch;
    $figures = $calendar->summary($june)['data'];
    $branchTotals[$branch] = array_sum(array_column($figures, 'transfers')) + array_sum(array_column($figures, 'excursions'))
        + array_sum(array_column($figures, 'suspended'));
    $busyRows = $allPages(static fn (int $page): array => $calendar->day(VOLUME_BUSY_DAY, false, $page))['rows'];
    check(array_values(array_intersect(array_column($busyRows, 'reservation_id'), array_column(array_filter($seed,
        static fn (array $service): bool => $service['branch'] === $branch), 'id'))) === array_column($busyRows, 'reservation_id'), 'A branch day shows only its services');
}
$reservationAccess->branch = null;
check(array_sum($branchTotals) === count($inJune) && min($branchTotals) > 0, 'Branch figures add up to the month');

// Search: every criterion over the whole history, all pages, in schedule order.
$matching = static function (callable $matches) use ($seed): array {
    $found = array_filter($seed, $matches);
    usort($found, static fn (array $a, array $b): int => [$a['date'], $a['time'], $a['id']] <=> [$b['date'], $b['time'], $b['id']]);

    return array_column($found, 'id');
};
$searchReport = [];
foreach ([
    [SearchCriterion::Code, '0111', null, static fn (array $s): bool => str_contains($s['code'], '0111')],
    [SearchCriterion::Holder, 'quintanilla', null, static fn (array $s): bool => str_contains($s['holder'], 'Quintanilla')],
    [SearchCriterion::Origin, 'cayo agujero', null, static fn (array $s): bool => $s['origin'] === $originNeedle],
    [SearchCriterion::Destination, 'muelle faro', null, static fn (array $s): bool => $s['destination'] === $destinationNeedle],
    [SearchCriterion::OriginDestination, 'agujero', 'faro', static fn (array $s): bool => $s['origin'] === $originNeedle && $s['destination'] === $destinationNeedle],
    [SearchCriterion::Agency, 'horizonte', null, static fn (array $s): bool => $s['agency'] === $agencies[0]],
    [SearchCriterion::AgencyReference, 'ndl-', null, static fn (array $s): bool => str_starts_with((string) $s['reference'], 'NDL-')],
    // The surname is shared by an agency contact and an internal seller.
    [SearchCriterion::SalesContact, 'marimon', null, static fn (array $s): bool => $s['contact'] === $contacts[0] || $s['seller'] === $sellerNeedle],
] as [$criterion, $text, $second, $matches]) {
    $found = $allPages(static fn (int $page): array => $reservations->list([], $page, new ReservationSearch($criterion, $text, $second)));
    $expected = $matching($matches);
    check($found['pages'] > 1 && array_column($found['rows'], 'id') === $expected, 'Search at volume by '.$criterion->value);
    $searchReport[] = sprintf('%s %d rows %d queries %d ms', $criterion->value, count($expected), max($found['queries']), $found['ms']);
    check(max($found['queries']) === VOLUME_SEARCH_QUERIES[$criterion->value], 'Search queries are fixed: '.$criterion->value);
}
echo sprintf("Calendar volume measures: %d reservations seeded in %d ms; month %d query %d ms; day of %d %d queries per page, %d ms at most; %s; whole block %d ms\n",
    count($seed), $volumeSeeded, $monthMeasure['queries'], $monthMeasure['ms'], VOLUME_BUSY_SERVICES, VOLUME_DAY_QUERIES, $dayMs, implode('; ', $searchReport),
    (int) ((hrtime(true) - $volumeSeedStarted) / 1e6));

DB::rollBack();
// ANALYZE's row and page counts survive the rollback while its statistics do not, which would mislead the planner
// for the modules that run next on this database.
foreach (array_keys($rows) as $table) {
    DB::unprepared('VACUUM (ANALYZE) '.$table);
}
$reservationAccess->operator = RES_OPERATOR;
