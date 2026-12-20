<?php

declare(strict_types=1);

use Apollo\Excursions\Application\Excursions;
use Apollo\Excursions\Domain\AvailabilityEvaluator;
use Apollo\Excursions\Domain\ExcursionInput;
use Apollo\Excursions\Domain\ExcursionProjection;
use Apollo\Excursions\Domain\ExcursionText;
use Apollo\Excursions\Domain\PickupInput;
use Apollo\Excursions\Domain\PickupPriority;

require dirname(__DIR__).'/identity/support.php';
$loader->addPsr4('Apollo\\Excursions\\', $root.'/modules/Apollo/Excursions/src');
$loader->addPsr4('Apollo\\Parties\\', $root.'/modules/Apollo/Parties/src');

$supplierRead = (new ReflectionClassConstant(Excursions::class, 'SUPPLIER_READ'))->getValue();
sort($supplierRead, SORT_STRING);
check($supplierRead === ['configuration.manage', 'finance.view', 'operations.dispatch', 'operations.view', 'reservations.view', 'reservations.write'],
    'Excursion supplier disclosure has exactly the approved capabilities.');

$excursionId = '10000000-0000-4000-8000-000000000001';
$shiftAmId = '10000000-0000-4000-8000-000000000002';
$shiftPmId = '10000000-0000-4000-8000-000000000003';
$supplierSentinelId = '10000000-0000-4000-8000-000000000099';
$placeId = '10000000-0000-4000-8000-000000000004';

// Midnight boundary in America/Santo_Domingo (always UTC-4).
$beforeMidnight = new DateTimeImmutable('2026-12-20T03:59:59Z'); // 2026-12-19 23:59:59 -04:00 (Saturday, ISO 6)
$atMidnight = new DateTimeImmutable('2026-12-20T04:00:00Z'); // 2026-12-20 00:00:00 -04:00 (Sunday, ISO 7)
$dateBeforeMidnight = ExcursionText::businessDate($beforeMidnight);
$dateAtMidnight = ExcursionText::businessDate($atMidnight);
check($dateBeforeMidnight === '2026-12-19', '03:59:59Z maps to previous Santo Domingo date');
check($dateAtMidnight === '2026-12-20', '04:00:00Z maps to next Santo Domingo date');

$baseExcursion = [
    'id'               => $excursionId,
    'active'           => true,
    'children_allowed' => true,
    'infants_allowed'  => true,
    'min_passengers'   => 2,
    'max_passengers'   => 8,
    'weekdays'         => [1, 2, 3, 4, 5, 6], // Monday-Saturday; Sunday excluded
    'seasons'          => [
        ['starts_on' => '2026-12-20', 'ends_on' => '2027-01-10'],
        ['starts_on' => '2027-06-01', 'ends_on' => null],
    ],
    'closed_dates' => ['2026-12-25'],
    'shifts'       => [
        ['id' => $shiftAmId, 'name' => 'AM', 'departure_time' => '08:30', 'active' => true],
        ['id' => $shiftPmId, 'name' => 'PM', 'departure_time' => '13:30', 'active' => false],
    ],
];

// Deactivated shift excluded from availability and midnight boundary switches weekday & season.
$resBeforeMidnight = AvailabilityEvaluator::evaluate($baseExcursion, $dateBeforeMidnight, 2, 0, 0);
check($resBeforeMidnight['available'] === false && $resBeforeMidnight['reasons'] === ['out_of_season'], 'Day before season starts_on is excluded');
check(count($resBeforeMidnight['shifts']) === 1 && $resBeforeMidnight['shifts'][0]['id'] === $shiftAmId, 'Only active shifts are exposed');

$resAtMidnight = AvailabilityEvaluator::evaluate($baseExcursion, $dateAtMidnight, 2, 0, 0);
check($resAtMidnight['available'] === false && $resAtMidnight['reasons'] === ['weekday'], 'Season starts_on included at 04:00Z but Sunday weekday is excluded');

// Season ends_on excluded; day before ends_on included; open-ended season included.
$onMondayInSeason = AvailabilityEvaluator::evaluate($baseExcursion, '2026-12-21', 2, 0, 0);
check($onMondayInSeason['available'] === true && $onMondayInSeason['reasons'] === [], 'Monday inside season is available');

$onSaturdayBeforeEnd = AvailabilityEvaluator::evaluate($baseExcursion, '2027-01-09', 2, 0, 0);
check($onSaturdayBeforeEnd['available'] === true, 'Day before ends_on is available');

$onSeasonEnd = AvailabilityEvaluator::evaluate(
    [...$baseExcursion, 'weekdays' => [1, 2, 3, 4, 5, 6, 7]],
    '2027-01-10',
    2,
    0,
    0,
);
check($onSeasonEnd['available'] === false && $onSeasonEnd['reasons'] === ['out_of_season'], 'Season ends_on is exclusive');

$openEndedSeason = AvailabilityEvaluator::evaluate($baseExcursion, '2028-01-01', 2, 0, 0);
check($openEndedSeason['available'] === true, 'Open-ended season covers later dates');

$emptySeasonAllYear = AvailabilityEvaluator::evaluate([...$baseExcursion, 'seasons' => []], '2025-03-03', 2, 0, 0);
check($emptySeasonAllYear['available'] === true, 'Empty seasons list means year-round operation');

// Every single unavailability reason independently.
$singleReasonCases = [
    ['inactive', [...$baseExcursion, 'active' => false], '2026-12-21', 2, 0, 0],
    ['weekday', $baseExcursion, '2026-12-27', 2, 0, 0],
    ['out_of_season', $baseExcursion, '2026-12-19', 2, 0, 0],
    ['closed_date', $baseExcursion, '2026-12-25', 2, 0, 0],
    ['children_not_allowed', [...$baseExcursion, 'children_allowed' => false], '2026-12-21', 2, 1, 0],
    ['infants_not_allowed', [...$baseExcursion, 'infants_allowed' => false], '2026-12-21', 2, 0, 1],
    ['below_minimum', $baseExcursion, '2026-12-21', 1, 0, 0],
    ['above_maximum', $baseExcursion, '2026-12-21', 9, 0, 0],
    ['no_active_shift', [...$baseExcursion, 'shifts' => [['id' => $shiftPmId, 'name' => 'PM', 'departure_time' => '13:30', 'active' => false]]], '2026-12-21', 2, 0, 0],
];
foreach ($singleReasonCases as [$expectedReason, $exc, $date, $a, $c, $i]) {
    $eval = AvailabilityEvaluator::evaluate($exc, $date, $a, $c, $i);
    check($eval['available'] === false && $eval['reasons'] === [$expectedReason], 'Expected single reason '.$expectedReason);
}

// Multiple blocking reasons simultaneously (including no_active_shift at the end).
$allBlocked = AvailabilityEvaluator::evaluate(
    [
        ...$baseExcursion,
        'active'           => false,
        'children_allowed' => false,
        'infants_allowed'  => false,
        'min_passengers'   => 4,
        'max_passengers'   => 1,
        'closed_dates'     => ['2026-06-07'],
        'shifts'           => [['id' => $shiftPmId, 'name' => 'PM', 'departure_time' => '13:30', 'active' => false]],
    ],
    '2026-06-07', // Sunday, out of season, closed_date
    1,
    1,
    1,
);
check(
    $allBlocked['available'] === false
    && $allBlocked['reasons'] === [
        'inactive',
        'weekday',
        'out_of_season',
        'closed_date',
        'children_not_allowed',
        'infants_not_allowed',
        'below_minimum',
        'above_maximum',
        'no_active_shift',
    ],
    'All unavailability reasons accumulate simultaneously ending in no_active_shift',
);

// Allowed date range boundaries (2000-01-01 to 2099-12-31) for availability, seasons and closed_dates.
check(AvailabilityEvaluator::evaluate([...$baseExcursion, 'seasons' => [], 'weekdays' => [1, 2, 3, 4, 5, 6, 7]], '2000-01-01', 2, 0, 0)['available'] === true, 'Minimum allowed date 2000-01-01 accepted');
check(AvailabilityEvaluator::evaluate([...$baseExcursion, 'seasons' => [], 'weekdays' => [1, 2, 3, 4, 5, 6, 7]], '2099-12-31', 2, 0, 0)['available'] === true, 'Maximum allowed date 2099-12-31 accepted');
fails(fn () => AvailabilityEvaluator::evaluate($baseExcursion, '1999-12-31', 2, 0, 0), InvalidArgumentException::class);
fails(fn () => AvailabilityEvaluator::evaluate($baseExcursion, '2100-01-01', 2, 0, 0), InvalidArgumentException::class);

$boundDatesInput = new ExcursionInput(
    'Borde Fechas',
    null,
    true,
    null,
    false,
    true,
    true,
    null,
    null,
    [1],
    [['starts_on' => '2000-01-01', 'ends_on' => '2099-12-31']],
    ['2000-01-01', '2099-12-31'],
    [['id' => null, 'name' => 'AM', 'departure_time' => '08:00', 'active' => true]],
    [],
);
check($boundDatesInput->seasons === [['starts_on' => '2000-01-01', 'ends_on' => '2099-12-31']], 'Boundary season dates accepted');
fails(fn () => new ExcursionInput('Bad Season Min', null, true, null, false, true, true, null, null, [1], [['starts_on' => '1999-12-31', 'ends_on' => '2026-01-01']], [], [['id' => null, 'name' => 'AM', 'departure_time' => '08:00', 'active' => true]], []), InvalidArgumentException::class);
fails(fn () => new ExcursionInput('Bad Season Max', null, true, null, false, true, true, null, null, [1], [['starts_on' => '2099-12-30', 'ends_on' => '2100-01-01']], [], [['id' => null, 'name' => 'AM', 'departure_time' => '08:00', 'active' => true]], []), InvalidArgumentException::class);
fails(fn () => new ExcursionInput('Bad Closed Min', null, true, null, false, true, true, null, null, [1], [], ['1999-12-31'], [['id' => null, 'name' => 'AM', 'departure_time' => '08:00', 'active' => true]], []), InvalidArgumentException::class);
fails(fn () => new ExcursionInput('Bad Closed Max', null, true, null, false, true, true, null, null, [1], [], ['2100-01-01'], [['id' => null, 'name' => 'AM', 'departure_time' => '08:00', 'active' => true]], []), InvalidArgumentException::class);

// Domain input validation checks.
$validInput = new ExcursionInput(
    '  Catamaran   Isla   Saona  ',
    "Salida\ncon equipo",
    true,
    480,
    true,
    true,
    false,
    2,
    20,
    [5, 1, 3],
    [['starts_on' => '2026-12-01', 'ends_on' => '2027-01-01'], ['starts_on' => '2027-01-01', 'ends_on' => '2027-03-01']],
    ['2026-12-25', '2026-12-24'],
    [['id' => $shiftAmId, 'name' => 'Turno  AM', 'departure_time' => '08:00', 'active' => true]],
    [$supplierSentinelId],
);
check($validInput->name === 'Catamaran Isla Saona', 'Normalized visible name');
check($validInput->weekdays === [1, 3, 5], 'Weekdays sorted');
check($validInput->closedDates === ['2026-12-24', '2026-12-25'], 'Closed dates sorted');

fails(fn () => new ExcursionInput('', null, true, null, false, true, true, null, null, [1], [], [], [['id' => null, 'name' => 'A', 'departure_time' => '08:00', 'active' => true]], []), InvalidArgumentException::class);
fails(fn () => new ExcursionInput("Bad\u{0085}Name", null, true, null, false, true, true, null, null, [1], [], [], [['id' => null, 'name' => 'A', 'departure_time' => '08:00', 'active' => true]], []), InvalidArgumentException::class);
fails(fn () => new ExcursionInput('Ok', null, true, 10081, false, true, true, null, null, [1], [], [], [['id' => null, 'name' => 'A', 'departure_time' => '08:00', 'active' => true]], []), InvalidArgumentException::class);
fails(fn () => new ExcursionInput('Ok', null, true, 60, false, true, true, 5, 4, [1], [], [], [['id' => null, 'name' => 'A', 'departure_time' => '08:00', 'active' => true]], []), InvalidArgumentException::class);
fails(fn () => new ExcursionInput('Ok', null, true, 60, false, true, true, null, null, [1, 1], [], [], [['id' => null, 'name' => 'A', 'departure_time' => '08:00', 'active' => true]], []), InvalidArgumentException::class);
fails(fn () => new ExcursionInput('Ok', null, true, 60, false, true, true, null, null, [1], [['starts_on' => '2026-01-01', 'ends_on' => '2026-06-01'], ['starts_on' => '2026-05-31', 'ends_on' => '2026-07-01']], [], [['id' => null, 'name' => 'A', 'departure_time' => '08:00', 'active' => true]], []), InvalidArgumentException::class);
fails(fn () => new ExcursionInput('Ok', null, true, 60, false, true, true, null, null, [1], [], [], [['id' => null, 'name' => 'A', 'departure_time' => '08:00', 'active' => false]], []), InvalidArgumentException::class);
fails(fn () => new ExcursionInput('Ok', null, false, 60, false, true, true, null, null, [1], [], [], [], []), InvalidArgumentException::class);
fails(fn () => new PickupInput($placeId, null, null, '24:00', 'Lobby', null, true), InvalidArgumentException::class);

// Table-driven PickupPriority resolution across all levels + inactive + miss.
$pShiftSupplier = ['id' => 'p-shift-supplier', 'shift_id' => $shiftAmId, 'supplier_id' => $supplierSentinelId, 'active' => true];
$pSupplier = ['id' => 'p-supplier', 'shift_id' => null, 'supplier_id' => $supplierSentinelId, 'active' => true];
$pShift = ['id' => 'p-shift', 'shift_id' => $shiftAmId, 'supplier_id' => null, 'active' => true];
$pGeneral = ['id' => 'p-general', 'shift_id' => null, 'supplier_id' => null, 'active' => true];
$pInactiveShiftSup = ['id' => 'p-inactive', 'shift_id' => $shiftAmId, 'supplier_id' => $supplierSentinelId, 'active' => false];
$pOtherSupplier = ['id' => 'p-other-sup', 'shift_id' => $shiftAmId, 'supplier_id' => '10000000-0000-4000-8000-000000000088', 'active' => true];

$priorityTable = [
    ['shift+supplier beats all others', [$pGeneral, $pShift, $pSupplier, $pShiftSupplier], $shiftAmId, $supplierSentinelId, 'p-shift-supplier'],
    ['inactive shift+supplier skipped, supplier wins next', [$pGeneral, $pShift, $pSupplier, $pInactiveShiftSup], $shiftAmId, $supplierSentinelId, 'p-supplier'],
    ['supplier-only beats shift-only', [$pGeneral, $pShift, $pSupplier], $shiftAmId, $supplierSentinelId, 'p-supplier'],
    ['shift-only beats general when no supplier matches', [$pGeneral, $pShift, $pOtherSupplier], $shiftAmId, $supplierSentinelId, 'p-shift'],
    ['general wins when neither shift nor supplier matches', [$pGeneral, $pOtherSupplier], $shiftAmId, $supplierSentinelId, 'p-general'],
    ['general wins with shift-only query if shift missing', [$pGeneral], $shiftPmId, null, 'p-general'],
    ['null returned when no rule matches', [$pShift, $pOtherSupplier], $shiftPmId, null, null],
];
foreach ($priorityTable as [$label, $rows, $qShift, $qSupplier, $expectedId]) {
    $picked = PickupPriority::select($rows, $qShift, $qSupplier);
    check(($picked['id'] ?? null) === $expectedId, $label);
}

// Conditional projection key-set invariants with sentinel supplier data.
$sampleRecord = [
    'id'                 => $excursionId,
    'name'               => 'Isla Saona',
    'description'        => null,
    'active'             => true,
    'duration_minutes'   => 480,
    'transport_included' => true,
    'children_allowed'   => true,
    'infants_allowed'    => true,
    'min_passengers'     => 1,
    'max_passengers'     => 20,
    'weekdays'           => [1, 3, 5],
    'seasons'            => [],
    'closed_dates'       => [],
    'shifts'             => [['id' => $shiftAmId, 'name' => 'AM', 'departure_time' => '08:00', 'active' => true]],
    'supplier_ids'       => [$supplierSentinelId],
    'revision'           => 1,
];
$sentinelNames = [$supplierSentinelId => 'Centinela Supplier Secreto'];

$publicExcursion = ExcursionProjection::excursion($sampleRecord, $sentinelNames, false);
$internalExcursion = ExcursionProjection::excursion($sampleRecord, $sentinelNames, true);
check(! array_key_exists('supplier_ids', $publicExcursion) && ! array_key_exists('suppliers', $publicExcursion), 'Public excursion hides supplier keys');
check(array_keys($publicExcursion) === ['id', 'name', 'description', 'active', 'duration_minutes', 'transport_included', 'children_allowed', 'infants_allowed', 'min_passengers', 'max_passengers', 'weekdays', 'seasons', 'closed_dates', 'shifts', 'revision'], 'Exact public excursion keys');
check(! str_contains(json_encode($publicExcursion, JSON_THROW_ON_ERROR), 'Centinela Supplier Secreto'), 'Sentinel supplier absent from public excursion JSON');
check($internalExcursion['suppliers'] === [['id' => $supplierSentinelId, 'name' => 'Centinela Supplier Secreto']], 'Internal view resolves supplier names');

$publicSnapshot = ExcursionProjection::excursionHistoryState($sampleRecord, false);
check(! array_key_exists('supplier_ids', $publicSnapshot), 'Public history hides supplier_ids');
$internalSnapshot = ExcursionProjection::excursionHistoryState($sampleRecord, true);
check($internalSnapshot['supplier_ids'] === [$supplierSentinelId], 'Internal history keeps supplier_ids');

$pickupRecord = [
    'id'           => '10000000-0000-4000-8000-000000000005',
    'excursion_id' => $excursionId,
    'place_id'     => $placeId,
    'shift_id'     => $shiftAmId,
    'supplier_id'  => $supplierSentinelId,
    'pickup_time'  => '07:45',
    'location'     => 'Lobby',
    'instructions' => null,
    'active'       => true,
    'revision'     => 1,
];
$publicPickup = ExcursionProjection::pickup($pickupRecord, [$placeId => 'Hotel Bavaro'], [$shiftAmId => ['name' => 'AM', 'departure_time' => '08:00']], $sentinelNames, false);
$internalPickup = ExcursionProjection::pickup($pickupRecord, [$placeId => 'Hotel Bavaro'], [$shiftAmId => ['name' => 'AM', 'departure_time' => '08:00']], $sentinelNames, true);
check(array_keys($publicPickup) === ['id', 'excursion_id', 'place_id', 'place_name', 'shift_id', 'shift_name', 'shift_departure_time', 'pickup_time', 'location', 'instructions', 'active', 'revision'], 'Exact public pickup keys');
check(! str_contains(json_encode($publicPickup, JSON_THROW_ON_ERROR), 'Centinela Supplier Secreto'), 'Sentinel supplier absent from public pickup JSON');
check($internalPickup['supplier_name'] === 'Centinela Supplier Secreto', 'Internal pickup includes supplier_name');

$publicPickupSnap = ExcursionProjection::pickupHistoryState($pickupRecord, false);
check(! array_key_exists('supplier_id', $publicPickupSnap), 'Public pickup snapshot hides supplier_id');

echo "Apollo excursions domain verified\n";
