<?php

declare(strict_types=1);

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Parties\Contracts\SupplierRead;
use Apollo\Rates\Contracts\ExcursionRateOptions;
use Apollo\Rates\Contracts\ExcursionRateQuote;
use Apollo\Rates\Contracts\ExcursionRateSearch;
use Apollo\Reservations\Application\OperationsBackfill;
use Apollo\Reservations\Application\ReservationCommand;
use Apollo\Reservations\Application\ReservationConflict;
use Apollo\Reservations\Application\ReservationFieldInvalid;
use Apollo\Reservations\Application\ReservationRestoreCommand;
use Apollo\Reservations\Application\Reservations;
use Apollo\Reservations\Application\ReservationStatusCommand;
use Apollo\Reservations\Application\ReservationStore;
use Apollo\Reservations\Application\ResolveExcursionRate;
use Apollo\Reservations\Contracts\RouteSync;
use Apollo\Reservations\Contracts\RouteSyncRequest;
use Apollo\Reservations\Contracts\RouteWithdrawalCause;
use Apollo\Reservations\Contracts\TransferRouteKind;
use Apollo\Reservations\Domain\CalendarRange;
use Apollo\Reservations\Domain\ExcursionReservationInput;
use Apollo\Reservations\Domain\FrozenRate;
use Apollo\Reservations\Domain\RateChoice;
use Apollo\Reservations\Domain\ReservationClock;
use Apollo\Reservations\Domain\ReservationHeaderInput;
use Apollo\Reservations\Domain\ReservationRouteInput;
use Apollo\Reservations\Domain\ReservationSchedule;
use Apollo\Reservations\Domain\ReservationSearch;
use Apollo\Reservations\Domain\ReservationStatus;
use Apollo\Reservations\Domain\ReservationText;
use Apollo\Reservations\Domain\SearchCriterion;
use Apollo\Reservations\Domain\VoucherProjection;

require dirname(__DIR__).'/identity/support.php';
$loader->addPsr4('Apollo\\Reservations\\', $root.'/modules/Apollo/Reservations/src');
$loader->addPsr4('Apollo\\Rates\\', $root.'/modules/Apollo/Rates/src');
$loader->addPsr4('Apollo\\Parties\\', $root.'/modules/Apollo/Parties/src');

$id = '00000000-0000-4000-8000-000000000013';
$otherId = '00000000-0000-4000-8000-000000000014';

// Midnight boundary in America/Santo_Domingo (always UTC-4).
$beforeMidnight = ReservationText::parseInstant('2026-12-20T03:59:59Z');
$atMidnight = ReservationText::parseInstant('2026-12-20T04:00:00Z');
check(ReservationText::businessDate($beforeMidnight) === '2026-12-19', '03:59:59Z is 23:59:59-04:00 previous business date');
check(ReservationText::formatBusinessInstant($beforeMidnight) === '2026-12-19T23:59:59-04:00', 'Santo Domingo offset before midnight');
check(ReservationText::businessDate($atMidnight) === '2026-12-20', '04:00:00Z is 00:00:00-04:00 next business date');
check(ReservationText::formatBusinessInstant($atMidnight) === '2026-12-20T00:00:00-04:00', 'Santo Domingo offset at midnight');

fails(fn () => ReservationText::parseInstant('2026-12-20T03:59:59'), InvalidArgumentException::class);
fails(fn () => ReservationText::parseInstant('2026-02-30T10:00:00Z'), InvalidArgumentException::class);
fails(fn () => ReservationText::parseInstant('2026-12-20T10:00:00+25:00'), InvalidArgumentException::class);

$minBoundary = new ReservationRouteInput(
    $id,
    $otherId,
    ReservationText::parseInstant('2000-01-01T00:00:00-04:00'),
    'private',
    null,
    RateChoice::pending(),
);
check($minBoundary->businessDate === '2000-01-01', 'Minimum allowed Santo Domingo business date');

$maxBoundary = new ReservationRouteInput(
    $id,
    $otherId,
    ReservationText::parseInstant('2099-12-31T23:59:59-04:00'),
    'private',
    null,
    RateChoice::pending(),
);
check($maxBoundary->businessDate === '2099-12-31', 'Maximum allowed Santo Domingo business date');

fails(fn () => new ReservationRouteInput(
    $id,
    $otherId,
    ReservationText::parseInstant('0001-01-01T00:00:00Z'),
    'private',
    null,
    RateChoice::pending(),
), InvalidArgumentException::class);
fails(fn () => new ReservationRouteInput(
    $id,
    $otherId,
    ReservationText::parseInstant('9999-12-31T23:59:59-12:00'),
    'private',
    null,
    RateChoice::pending(),
), InvalidArgumentException::class);

// Header invariants: missing contact allowed, counts independent of members, C1 rejected, multiline notes allowed.
$header = new ReservationHeaderInput(
    'Ana María Pérez',
    null,
    null,
    2,
    0,
    0,
    ['Member One', 'Member Two', 'Member Three'],
    'es',
    "Line 1\nLine 2",
    "Internal\nSecret",
    'office',
    null,
    null,
    null,
    false,
    null,
);
check($header->channel === 'b2c' && $header->totalPassengers() === 2, 'Office derives b2c and member count is independent');
fails(fn () => new ReservationHeaderInput("Ana\u{0085}", null, null, 1, 0, 0, [], null, null, null, 'office', null, null, null, false, null), InvalidArgumentException::class);
fails(fn () => new ReservationHeaderInput('   ', null, null, 1, 0, 0, [], null, null, null, 'office', null, null, null, false, null), InvalidArgumentException::class);
fails(fn () => new ReservationHeaderInput('Ana', null, null, 0, 0, 0, [], null, null, null, 'office', null, null, null, false, null), InvalidArgumentException::class);
fails(fn () => new ReservationHeaderInput('Ana', null, null, 1, 0, 0, array_fill(0, 201, 'Guest'), null, null, null, 'office', null, null, null, false, null), InvalidArgumentException::class);
fails(fn () => new ReservationHeaderInput('Ana', null, null, 1, 0, 0, ["Guest\u{0085}"], null, null, null, 'office', null, null, null, false, null), InvalidArgumentException::class);
fails(fn () => new ReservationHeaderInput('Ana', null, null, 1, 0, 0, [], null, "Bad\u{0085}", null, 'office', null, null, null, false, null), InvalidArgumentException::class);
fails(fn () => new ReservationHeaderInput('Ana', null, null, 1, 0, 0, [], null, null, null, 'office', $id, null, null, false, null), InvalidArgumentException::class);
fails(fn () => new ReservationHeaderInput('Ana', null, null, 1, 0, 0, [], null, null, null, 'representative', $id, null, null, false, 1), InvalidArgumentException::class);
fails(fn () => new ReservationHeaderInput('Ana', null, null, 1, 0, 0, [], null, null, null, 'agency', $id, null, null, false, 1), InvalidArgumentException::class);

$routeA = new ReservationRouteInput($id, $otherId, $beforeMidnight, 'private', 'AA100', RateChoice::authorized($id, 1));
$routeB = new ReservationRouteInput($id, $otherId, $beforeMidnight, 'private', 'AA101', RateChoice::authorized($id, 1));
check((new ReservationCommand($id, $id, 0, $header, [$routeA]))->fingerprint()
    !== (new ReservationCommand($id, $id, 0, $header, [$routeB]))->fingerprint(), 'Flight is part of command fingerprint');
$legacyRoute = array_diff_key($routeA->fingerprintData(), ['id' => null, ...$routeA->overrides()]);
$legacyFingerprint = hash('sha256', json_encode([$id, 0, $header->fingerprintData(), $legacyRoute], JSON_THROW_ON_ERROR));
check((new ReservationCommand($id, $id, 0, $header, [$routeA]))->matchesFingerprint($legacyFingerprint, $otherId), 'Legacy single-route requests can replay');
check(! (new ReservationCommand($id, $id, 0, $header, [$routeB]))->matchesFingerprint($legacyFingerprint, $otherId), 'Legacy replay still rejects different flight data');

$frozen = FrozenRate::authorized($id, [
    'id'             => $id,
    'revision'       => 1,
    'amount'         => '50.00',
    'child_amount'   => null,
    'infant_amount'  => null,
    'charge_unit'    => 'service',
    'currency'       => 'USD',
    'vehicle'        => 'SUV',
    'max_passengers' => 4,
], 2, 0, 0);
check($frozen->total === '50.00' && $frozen->totalStatus === 'calculated', 'Frozen rate computes total');
$aged = static fn (?string $child, ?string $infant, int ...$ages): FrozenRate => FrozenRate::authorized($id, [
    'id'             => $id, 'revision' => 1, 'amount' => '50.00', 'child_amount' => $child, 'infant_amount' => $infant,
    'charge_unit'    => 'person', 'currency' => 'USD', 'vehicle' => 'SUV', 'max_passengers' => 9,
], ...$ages);
check($aged('20.50', '0.00', 2, 2, 1)->total === '141.00' && $aged('20.50', '0.00', 2, 2, 1)->rate['child_amount'] === '20.50', 'Declared ages are charged and frozen');
check($aged('20.50', '0.00', 0, 0, 1)->total === '0.00' && $aged('20.50', '0.00', 0, 0, 1)->totalStatus === 'calculated', 'A free total is a calculated amount');
check($aged(null, '0.00', 2, 1, 0)->total === null && $aged(null, '0.00', 2, 1, 0)->totalStatus === 'rule_pending', 'An undeclared child amount is never estimated');

$voucher = VoucherProjection::fromReservation([
    'id'                     => $id,
    'code'                   => 'R-000001',
    'revision'               => 2,
    'branch_id'              => 'branch-a',
    'holder_name'            => 'Ana María Pérez',
    'email'                  => 'private-email@example.invalid',
    'phone'                  => '809-555-0199',
    'members'                => [],
    'adults'                 => 2,
    'children'               => 0,
    'infants'                => 0,
    'public_notes'           => 'Public note',
    'internal_notes'         => 'INTERNAL-SENTINEL-SECRET',
    'source'                 => 'representative',
    'agency_id'              => null,
    'agency_name'            => 'Ignored Agency',
    'agency_reference'       => 'IGNORED-REF',
    'representative_user_id' => 42,
    'routes'                 => [[
        'id'               => $otherId,
        'origin_id'        => $id,
        'destination_id'   => $otherId,
        'origin_name'      => 'PUJ Airport',
        'destination_name' => 'Synthetic Lodging',
        'kind'             => 'arrival',
        'mode'             => 'private',
        'scheduled_at'     => '2026-12-19T23:59:59-04:00',
        'flight'           => 'AA100',
        'rate'             => ['amount' => '50.00'],
        'total'            => '50.00',
    ]],
]);
$expectedVoucherKeys = ['adults', 'agency_name', 'agency_reference', 'children', 'code', 'holder_name', 'infants', 'members', 'public_notes', 'revision', 'routes', 'status', 'type'];
$voucherKeys = array_keys($voucher);
sort($voucherKeys);
check($voucherKeys === $expectedVoucherKeys, 'Voucher matches exact allowlist keys');
$routeKeys = array_keys($voucher['routes'][0]);
sort($routeKeys);
check($routeKeys === ['destination_name', 'flight', 'kind', 'mode', 'origin_name', 'scheduled_at'], 'Voucher route matches exact allowlist keys');
$encodedVoucher = json_encode($voucher, JSON_THROW_ON_ERROR);
check(! str_contains($encodedVoucher, 'INTERNAL-SENTINEL-SECRET')
    && ! str_contains($encodedVoucher, 'private-email@example.invalid')
    && ! str_contains($encodedVoucher, '809-555-0199')
    && ! str_contains($encodedVoucher, '50.00')
    && ! str_contains($encodedVoucher, 'Ignored Agency')
    && ! str_contains($encodedVoucher, 'IGNORED-REF')
    && ! str_contains($encodedVoucher, $id)
    && ! str_contains($encodedVoucher, $otherId), 'Voucher leaks no private, commercial or internal values');

foreach ([
    ['airport', 'point_of_interest', TransferRouteKind::Arrival],
    ['lodging', 'seaport', TransferRouteKind::Departure],
    ['airport', 'seaport', TransferRouteKind::Interport],
    ['lodging', 'point_of_interest', TransferRouteKind::Local],
] as [$from, $to, $kind]) {
    check(TransferRouteKind::classify($from, $to) === $kind, 'Route kind follows catalog place types');
}
fails(fn () => new ReservationRouteInput($id, $id, $beforeMidnight, 'private', null, RateChoice::pending()), InvalidArgumentException::class);
fails(fn () => new ReservationRouteInput($id, $otherId, $beforeMidnight, 'private', null, RateChoice::pending(), adults: 1), InvalidArgumentException::class);

$syncReq = new RouteSyncRequest('operator-a', $id, 1, $otherId, null, $id, $otherId, false, RouteSyncRequest::CHANGEABLE_FIELDS, '2026-12-20T00:00:00+00:00', TransferRouteKind::Arrival);
check($syncReq->changedFields === ['origin', 'destination', 'scheduled_at', 'mode', 'passengers', 'flight', 'lead_name'], 'RouteSyncRequest accepts valid changed fields');
fails(fn () => new RouteSyncRequest('operator-a', $id, 1, $otherId, null, $id, $otherId, false, ['flight', 'flight'], '2026-12-20T00:00:00+00:00', TransferRouteKind::Arrival), InvalidArgumentException::class);
fails(fn () => new RouteSyncRequest('operator-a', $id, 1, $otherId, null, $id, $otherId, false, ['scheduled_at', 'scheduled_at'], '2026-12-20T00:00:00+00:00', TransferRouteKind::Arrival), InvalidArgumentException::class);
fails(fn () => new RouteSyncRequest('operator-a', $id, 1, $otherId, null, $id, $otherId, false, ['holder_name'], '2026-12-20T00:00:00+00:00', TransferRouteKind::Arrival), InvalidArgumentException::class);

$syncIntent = static fn (bool $create, ?RouteWithdrawalCause $withdrawal, bool $reactivation, ?string $scheduledAt, array $fields = []): RouteSyncRequest => new RouteSyncRequest(
    'operator-a', $id, 1, $otherId, null, $id, $otherId, $create, $fields, '2026-12-20T00:00:00+00:00', TransferRouteKind::Arrival, $withdrawal, $reactivation, $scheduledAt,
);
foreach (RouteWithdrawalCause::cases() as $cause) {
    check($syncIntent(false, $cause, false, '2026-12-20T00:00:00+00:00')->withdrawal === $cause, 'Withdrawal carries its cause and schedule');
}
foreach ([
    [true, RouteWithdrawalCause::RouteRemoved, false, '2026-12-20T00:00:00+00:00'],
    [false, RouteWithdrawalCause::ReservationSuspended, true, '2026-12-20T00:00:00+00:00'],
    [true, null, true, null],
    [false, RouteWithdrawalCause::ReservationSuspended, false, null],
    [false, null, false, '2026-12-20T00:00:00+00:00'],
    [false, null, true, null, ['flight']],
] as $invalidIntent) {
    fails(fn () => $syncIntent(...$invalidIntent), InvalidArgumentException::class);
}

foreach (['active' => ['suspended', 'cancelled'], 'suspended' => ['active', 'cancelled'], 'cancelled' => []] as $from => $allowed) {
    foreach (ReservationStatus::cases() as $target) {
        check(ReservationStatus::from($from)->canBecome($target) === in_array($target->value, $allowed, true), 'Reservation status transition '.$from.' to '.$target->value);
    }
}
check((new ReservationStatusCommand($id, $otherId, 1, ReservationStatus::Suspended, null))->reason === null, 'Suspension reason is optional');
check((new ReservationStatusCommand($id, $otherId, 1, ReservationStatus::Cancelled, "  Motivo\ninterno "))->reason === "Motivo\ninterno", 'Cancellation reason is trimmed');
foreach ([
    [1, ReservationStatus::Cancelled, null], [1, ReservationStatus::Cancelled, ''], [1, ReservationStatus::Cancelled, " \u{00a0}"],
    [1, ReservationStatus::Suspended, ' '], [1, ReservationStatus::Suspended, str_repeat('a', 501)], [1, ReservationStatus::Suspended, "a\0b"],
    [0, ReservationStatus::Suspended, null], [1, ReservationStatus::Active, null],
] as [$revision, $target, $reason]) {
    fails(fn () => new ReservationStatusCommand($id, $otherId, $revision, $target, $reason), InvalidArgumentException::class);
}
check((new ReservationStatusCommand($id, $otherId, 1, ReservationStatus::Suspended, 'Motivo'))->fingerprint()
    !== (new ReservationStatusCommand($id, $otherId, 1, ReservationStatus::Cancelled, 'Motivo'))->fingerprint(), 'Status fingerprint separates actions');

$scheduleRoute = static fn (string $instant, ?string $flight = null): ReservationRouteInput => new ReservationRouteInput($id, $otherId, ReservationText::parseInstant($instant), 'private', $flight, RateChoice::pending());
$scheduleSnapshot = ['type' => 'transfer', 'routes' => [
    ['origin_id' => $id, 'destination_id' => $otherId, 'scheduled_at' => '2031-01-01T10:00:00-04:00'],
    ['origin_id' => $id, 'destination_id' => $otherId, 'scheduled_at' => '2031-01-02T10:00:00-04:00'],
]];
check(ReservationSchedule::fromSnapshot($scheduleSnapshot) === ReservationSchedule::fromInput(
    [$scheduleRoute('2031-01-02T14:00:00Z', 'AA1'), $scheduleRoute('2031-01-01T14:00:00Z')], null,
), 'Reordering, flight changes and equivalent offsets are not a reschedule');
check(ReservationSchedule::fromSnapshot($scheduleSnapshot) !== ReservationSchedule::fromInput(
    [$scheduleRoute('2031-01-02T14:00:00Z'), $scheduleRoute('2031-01-01T14:01:00Z')], null,
), 'A different time is a reschedule');
check(ReservationSchedule::fromSnapshot($scheduleSnapshot) !== ReservationSchedule::fromInput([$scheduleRoute('2031-01-01T14:00:00Z')], null), 'Removing a route is a reschedule');
$scheduleExcursion = ['type' => 'excursion', 'excursion' => ['excursion_id' => $id, 'service_date' => '2031-01-01', 'shift_id' => $otherId]];
foreach ([[$id, '2031-01-01', $otherId, true], [$id, '2031-01-02', $otherId, false], [$id, '2031-01-01', $id, false], [$otherId, '2031-01-01', $otherId, false]] as [$product, $date, $shift, $same]) {
    check((ReservationSchedule::fromSnapshot($scheduleExcursion) === ReservationSchedule::fromInput([],
        new ExcursionReservationInput($product, $date, $shift, null, null, false, '07:30', null, null))) === $same, 'Excursion reschedule compares product, date and shift only');
}
$editIntent = new ReservationCommand($id, $otherId, 1, $header, [$scheduleRoute('2031-01-01T14:00:00Z')]);
$reactivateIntent = new ReservationCommand($id, $otherId, 1, $header, [$scheduleRoute('2031-01-01T14:00:00Z')], reactivate: true);
check($editIntent->fingerprint() !== $reactivateIntent->fingerprint()
    && ! $reactivateIntent->matchesFingerprint($editIntent->fingerprint(), null), 'Reactivation never replays an edit');
fails(fn () => new ReservationCommand($id, $id, 0, $header, [$scheduleRoute('2031-01-01T14:00:00Z')], reactivate: true), InvalidArgumentException::class);

$excursion = new ExcursionReservationInput($id, '2031-01-01', $otherId, null, null, false, '07:30', null, null);
fails(fn () => new ReservationCommand($id, $id, 0, $header, [], $excursion), ReservationFieldInvalid::class);
fails(fn () => new ReservationCommand($id, $id, 0, $header, [$routeA], $excursion), InvalidArgumentException::class);
fails(fn () => new ExcursionReservationInput($id, '2031-01-01', $otherId, null, null, false, '24:00', null, null), InvalidArgumentException::class);
fails(fn () => new ExcursionReservationInput($id, '2031-01-01', $otherId, null, null, false, null, null, str_repeat('a', 2001)), InvalidArgumentException::class);

// Excursion rate choice: explicit, revalidated and frozen.
$excursionHeader = static fn (int $adults, int $children = 0, int $infants = 0): ReservationHeaderInput => new ReservationHeaderInput(
    'Ana', null, '8095550100', $adults, $children, $infants, [], null, null, null, 'office', null, null, null, false, null,
);
$chosen = static fn (?RateChoice $choice, string $date = '2031-01-01'): ExcursionReservationInput => new ExcursionReservationInput($id, $date, $otherId, null, null, false, '07:30', null, null, $choice);
$legacyExcursionFingerprint = hash('sha256', json_encode([$id, 0, $excursionHeader(2)->fingerprintData(), ['excursion' => [
    'excursionId' => $id, 'serviceDate' => '2031-01-01', 'shiftId' => $otherId, 'lodgingId' => null, 'supplierId' => null, 'hasSupplier' => false,
    'pickupTime'  => '07:30', 'pickupLocation' => null, 'details' => null,
]]], JSON_THROW_ON_ERROR));
$excursionFingerprint = static fn (?RateChoice $choice): string => (new ReservationCommand($id, $id, 0, $excursionHeader(2), [], $chosen($choice)))->fingerprint();
check($excursionFingerprint(null) === $legacyExcursionFingerprint && $excursionFingerprint(RateChoice::pending()) === $legacyExcursionFingerprint,
    'Excursions recorded before rates still replay');
check(count(array_unique(array_map($excursionFingerprint, [null, RateChoice::authorized($id, 1), RateChoice::authorized($id, 2), RateChoice::authorized($id, 1, 1), RateChoice::authorized($id, 1, 2)]))) === 5,
    'Rate, revision and units are part of the excursion intent');
fails(fn () => $excursionFingerprint(RateChoice::keep()), InvalidArgumentException::class);
foreach ([0, RateChoice::MAX_UNITS + 1] as $units) {
    fails(fn () => RateChoice::authorized($id, 1, $units), InvalidArgumentException::class);
}
fails(fn () => new ReservationCommand($id, $id, 0, $header, [new ReservationRouteInput($id, $otherId, $beforeMidnight, 'private', null, RateChoice::authorized($id, 1, 2))]), InvalidArgumentException::class);

$rateCatalog = new class implements ExcursionRateOptions
{
    /** @var list<array<string, mixed>> */
    public array $rates = [];

    public ?ExcursionRateSearch $last = null;

    public function options(string $operator, ExcursionRateSearch $search): array
    {
        $this->last = $search;

        return array_map(static fn (array $rate): array => [
            ...$rate, 'quote' => ExcursionRateQuote::calculate($rate, $search->adults, $search->children, $search->infants),
        ], $this->rates);
    }
};
$excursionRate = static fn (array $changes): array => [...[
    'id'             => $id, 'revision' => 1, 'shift_id' => null, 'charge_unit' => 'person', 'currency' => 'USD', 'amount' => '80.00', 'child_amount' => null,
    'infant_amount'  => null, 'max_passengers' => null, 'unit_name' => null, 'unit_capacity' => null,
], ...$changes];
$excursionPricing = new ResolveExcursionRate($rateCatalog);
$price = static fn (?RateChoice $choice, ReservationHeaderInput $who, ?array $before = null, bool $reactivate = false, string $date = '2031-01-01'): array => $excursionPricing->resolve('operator', $chosen($choice, $date), $who, $before, $reactivate);
$refused = static function (callable $work, string $code): void {
    try {
        $work();
    } catch (ReservationConflict $conflict) {
        check($conflict->errorCode === $code, 'Expected '.$code.', got '.$conflict->errorCode);

        return;
    }
    check(false, 'Expected '.$code);
};
$pendingRate = ['rate_status' => 'pending', 'rate' => null, 'lines' => [], 'total' => null, 'total_status' => 'rate_pending'];
check($price(null, $excursionHeader(2)) === $pendingRate, 'Without a compatible rate the excursion is pending and has no amount');
$refused(fn () => $price(RateChoice::authorized($id, 1), $excursionHeader(2)), 'rate_changed');
$rateCatalog->rates = [$excursionRate(['child_amount' => '40.00', 'infant_amount' => '0.00'])];
$refused(fn () => $price(null, $excursionHeader(2)), 'rate_available');
$refused(fn () => $price(RateChoice::authorized($id, 2), $excursionHeader(2)), 'rate_changed');
$family = $price(RateChoice::authorized($id, 1), $excursionHeader(2, 1, 1));
check($family['total'] === '200.00' && $family['total_status'] === 'calculated' && count($family['lines']) === 3 && $family['rate']['units'] === null
    && ! array_key_exists('quote', $family['rate']), 'The chosen rate, lines and total are frozen');
check($rateCatalog->last == new ExcursionRateSearch($id, $otherId, '2031-01-01', 2, 1, 1), 'The rate is searched for the exact service');
check($price(RateChoice::authorized($id, 1), $excursionHeader(0, 0, 1))['total'] === '0.00', 'A free excursion has a calculated total');
$rateCatalog->rates = [$excursionRate([])];
$undeclared = $price(RateChoice::authorized($id, 1), $excursionHeader(2, 1));
check($undeclared['rate_status'] === 'authorized' && $undeclared['total'] === null && $undeclared['total_status'] === 'rule_pending', 'Undeclared children leave the total pending');
fails(fn () => $price(RateChoice::authorized($id, 1, 1), $excursionHeader(2)), ReservationFieldInvalid::class);
$rateCatalog->rates = [$excursionRate(['charge_unit' => 'unit', 'unit_name' => 'Buggy', 'unit_capacity' => 2])];
mt_srand(20261226);
for ($i = 0; $i < 200; $i++) {
    [$adults, $children, $infants] = [mt_rand(1, 20), mt_rand(0, 20), mt_rand(0, 20)];
    $minimum = intdiv($adults + $children + $infants + 1, 2);
    $who = $excursionHeader($adults, $children, $infants);
    $extra = mt_rand(0, 5);
    check($price(RateChoice::authorized($id, 1), $who)['rate']['units'] === $minimum, 'Units default to the minimum');
    check($price(RateChoice::authorized($id, 1, $minimum + $extra), $who)['total'] === 80 * ($minimum + $extra).'.00', 'More units are charged as chosen');
    if ($minimum > 1) {
        fails(fn () => $price(RateChoice::authorized($id, 1, $minimum - 1), $who), ReservationFieldInvalid::class);
    }
}

// Keep preserves the frozen amounts; reactivation revalidates them.
$frozenExcursion = $price(RateChoice::authorized($id, 1, 3), $excursionHeader(2));
$before = ['agency_id' => null, 'adults' => 2, 'children' => 0, 'infants' => 0,
    'excursion'        => ['excursion_id' => $id, 'service_date' => '2031-01-01', 'shift_id' => $otherId, ...$frozenExcursion]];
$rateCatalog->rates[0] = [...$rateCatalog->rates[0], 'revision' => 2, 'amount' => '95.00'];
check($price(RateChoice::keep(), $excursionHeader(2), $before) === $frozenExcursion, 'Keep never recalculates');
$refused(fn () => $price(RateChoice::keep(), $excursionHeader(2), $before, true), 'rate_changed');
foreach ([
    fn () => $price(RateChoice::keep(), $excursionHeader(3), $before),
    fn () => $price(RateChoice::keep(), $excursionHeader(2), $before, false, '2031-01-08'),
    fn () => $price(RateChoice::keep(), $excursionHeader(2), [...$before, 'agency_id' => $otherId]),
    fn () => $price(RateChoice::keep(), $excursionHeader(2), [...$before, 'excursion' => [...$before['excursion'], 'shift_id' => $id]]),
] as $contextChanged) {
    $refused($contextChanged, 'rate_selection_required');
}
$rateCatalog->rates[0] = [...$rateCatalog->rates[0], 'revision' => 1, 'amount' => '80.00'];
check($price(RateChoice::keep(), $excursionHeader(2), $before, true) === $frozenExcursion, 'Reactivation keeps the frozen units of a rate that is still valid');
check(ResolveExcursionRate::choiceFrom(['rate_status' => 'pending', 'total' => null]) == RateChoice::pending(), 'Excursions recorded before rates restore as pending');

$access = new class($id) implements OperatorAccess
{
    public bool $showSuppliers = false;

    public function __construct(private readonly string $membershipId) {}

    public function authorizeAny(array $capabilities): AuthorizedActor
    {
        check($capabilities === SupplierRead::CAPABILITIES, 'Supplier read uses the published Parties policy');
        if (! $this->showSuppliers) {
            throw new AccessDenied;
        }

        return new AuthorizedActor(1, $this->membershipId, 'operator-a', null);
    }
};
$supplierRead = new SupplierRead($access);
check(! $supplierRead->allowed(), 'Supplier permission fails closed');
$access->showSuppliers = true;
check($supplierRead->allowed(), 'Supplier permission respects the authorizer');

$excursionVoucher = VoucherProjection::fromReservation([
    ...$voucher,
    'type'      => 'excursion',
    'excursion' => [
        'excursion_name' => 'Synthetic excursion', 'service_date' => '2031-01-01', 'shift_name' => 'Morning', 'shift_time' => '08:00',
        'supplier_id'    => $id, 'details' => 'Internal fixture details',
        'pickup'         => ['time' => '07:30', 'location' => 'Lobby', 'instructions' => 'Wait by the sign', 'pending' => false, 'configuration_id' => $otherId],
    ],
]);
check(array_keys($excursionVoucher['excursion']) === ['excursion_name', 'service_date', 'shift_name', 'shift_time', 'pickup']
    && array_keys($excursionVoucher['excursion']['pickup']) === ['time', 'location', 'instructions', 'pending']
    && ! isset($excursionVoucher['routes']), 'Excursion voucher projects only public service and pickup fields');

foreach (['active', 'suspended', 'cancelled'] as $status) {
    $statusVoucher = VoucherProjection::fromReservation([...$voucher, 'status' => $status, 'status_reason' => 'Private status reason']);
    check($statusVoucher['status'] === $status && ! str_contains(json_encode($statusVoucher, JSON_THROW_ON_ERROR), 'Private status reason'),
        'Voucher exposes the status without its internal reason');
}
check(VoucherProjection::fromReservation(array_diff_key($voucher, ['status' => null]))['status'] === 'active', 'Voucher defaults earlier reservations to active');

// Restore command invariants and fingerprint isolation.
check(['reservations.write'] === Reservations::RESTORE_CAPABILITIES, 'Restore capability is isolated in one policy constant');
$restorePlain = new ReservationRestoreCommand($id, $otherId, 2, 1, null);
$restoreWithReason = new ReservationRestoreCommand($id, $otherId, 2, 1, "  Motivo\nrestauración  ");
check($restorePlain->reason === null && $restoreWithReason->reason === "Motivo\nrestauración", 'Restore reason is optional and trimmed');
check($restorePlain->fingerprint() !== $restoreWithReason->fingerprint(), 'Restore fingerprint includes reason');
check($restorePlain->fingerprint() !== (new ReservationRestoreCommand($id, $otherId, 3, 1, null))->fingerprint(), 'Restore fingerprint includes expected revision');
check($restorePlain->fingerprint() !== (new ReservationRestoreCommand($id, $otherId, 3, 2, null))->fingerprint(), 'Restore fingerprint includes source revision');
foreach ([
    [0, 1, null], [2, 0, null], [2, 1, ''], [2, 1, " \u{00a0}"], [2, 1, str_repeat('a', 501)], [2, 1, "a\0b"],
] as [$expectedRev, $sourceRev, $reason]) {
    fails(fn () => new ReservationRestoreCommand($id, $otherId, $expectedRev, $sourceRev, $reason), InvalidArgumentException::class);
}
$restoreCmd = new ReservationCommand($id, $otherId, 2, $header, [$routeA], restore: $restorePlain);
$plainEditCmd = new ReservationCommand($id, $otherId, 2, $header, [$routeA]);
check($restoreCmd->fingerprint() === $restorePlain->fingerprint(), 'ReservationCommand delegates restore fingerprint');
check($restoreCmd->fingerprint() !== $plainEditCmd->fingerprint()
    && ! $restoreCmd->matchesFingerprint($plainEditCmd->fingerprint(), null)
    && ! $plainEditCmd->matchesFingerprint($restoreCmd->fingerprint(), null), 'Restore fingerprint never collides with edit');
fails(fn () => new ReservationCommand($id, $id, 0, $header, [$routeA], restore: $restorePlain), InvalidArgumentException::class);
fails(fn () => new ReservationCommand($id, $otherId, 2, $header, [$routeA], reactivate: true, restore: $restorePlain), InvalidArgumentException::class);

check(count((new CalendarRange('2031-01-01', '2031-02-11'))->dates) === 42 && (new CalendarRange('2028-02-28', '2028-03-01'))->dates === ['2028-02-28', '2028-02-29', '2028-03-01']
    && (new CalendarRange('2031-01-01', '2031-01-01'))->dates === ['2031-01-01'], 'Calendar ranges are inclusive and hold up to six weeks');
foreach ([['2031-01-01', '2031-02-12'], ['2031-01-02', '2031-01-01'], ['2031-02-30', '2031-03-01'], ['0001-01-01', '9999-12-31']] as [$from, $to]) {
    fails(fn () => new CalendarRange($from, $to), InvalidArgumentException::class);
}
check(ReservationText::normalize("  JOSÉ\u{00a0} \t Ñandú ") === 'jose nandu', 'Search text ignores case, accents and repeated spaces');
check((new ReservationSearch(SearchCriterion::OriginDestination, 'ab', '%_'))->destinationText === '%_', 'Search accepts literal wildcards');
foreach ([
    [SearchCriterion::Holder, 'a'], [SearchCriterion::Holder, " a \u{0301} "], [SearchCriterion::Holder, ''], [SearchCriterion::Holder, "ab\n"],
    [SearchCriterion::Holder, str_repeat('a', 161)], [SearchCriterion::Holder, 'ab', 'cd'], [SearchCriterion::OriginDestination, 'ab'], [SearchCriterion::OriginDestination, 'ab', 'c'],
] as $invalidSearch) {
    fails(fn () => new ReservationSearch(...$invalidSearch), InvalidArgumentException::class);
}

// OperationsBackfill: deterministic operationId, idempotence across runs, business-date cutoff via ReservationClock, and skipped count.
$backfillTargets = [
    [
        'service_date'        => '2030-12-31',
        'type'                => 'excursion',
        'operator_id'         => 'operator-a',
        'actor_user_id'       => 5,
        'actor_membership_id' => $id,
        'branch_id'           => null,
        'reservation_id'      => '00000000-0000-4000-8000-000000000099',
        'route_id'            => null,
        'kind'                => null,
        'supplier_id'         => $otherId,
        'occurred_at'         => '2030-12-01T12:00:00+00:00',
    ],
    [
        'service_date'        => '2031-01-01',
        'type'                => 'excursion',
        'operator_id'         => 'operator-a',
        'actor_user_id'       => 5,
        'actor_membership_id' => $id,
        'branch_id'           => 'branch-1',
        'reservation_id'      => $id,
        'route_id'            => null,
        'kind'                => null,
        'supplier_id'         => $otherId,
        'occurred_at'         => '2031-01-01T12:00:00+00:00',
    ],
    [
        'service_date'        => '2031-01-02',
        'type'                => 'transfer',
        'operator_id'         => 'operator-a',
        'actor_user_id'       => 5,
        'actor_membership_id' => $id,
        'branch_id'           => null,
        'reservation_id'      => $otherId,
        'route_id'            => $id,
        'kind'                => 'local',
        'supplier_id'         => null,
        'occurred_at'         => '2031-01-02T12:00:00+00:00',
    ],
];
$seenFromDate = null;
$backfillStore = new class($backfillTargets, $seenFromDate) implements ReservationStore
{
    public function __construct(private array $targets, private ?string &$seenFromDate) {}

    public function atomic(string $operator, string $operationId, callable $work): array
    {
        return $work();
    }

    public function previous(string $operator, string $operationId): ?array
    {
        return null;
    }

    public function find(string $operator, ?string $branchId, string $id): ?array
    {
        return null;
    }

    public function list(string $operator, ?string $branchId, array $filters, int $page, ?array $search = null): array
    {
        return ['data' => [], 'page' => 1, 'has_more' => false];
    }

    public function representativeIds(string $operator, ?string $branchId): array
    {
        return [];
    }

    public function save(AuthorizedActor $actor, ReservationCommand $command, array $resolved, ?array $before, ?array $excursion = null): array
    {
        return [];
    }

    public function saveStatus(AuthorizedActor $actor, ReservationStatusCommand $command, array $before): array
    {
        return [];
    }

    public function lastSuspension(string $operator, string $id): ?array
    {
        return null;
    }

    public function revisionSnapshot(string $operator, string $id, int $revision): ?array
    {
        return null;
    }

    public function history(string $operator, string $id, int $page): array
    {
        return ['data' => [], 'page' => 1, 'has_more' => false];
    }

    public function runInTransaction(callable $work): mixed
    {
        return $work();
    }

    public function activeOperationalTargets(string $fromDate, ?string $operator = null): array
    {
        $this->seenFromDate = $fromDate;

        return [
            'targets' => array_values(array_filter(
                $this->targets,
                static fn (array $target): bool => $target['service_date'] >= $fromDate,
            )),
            'skipped' => 1,
        ];
    }
};
$seenRequests = [];
$seenKeys = [];
$backfillSync = new class($seenRequests, $seenKeys) implements RouteSync
{
    public function __construct(private array &$requests, private array &$keys) {}

    public function syncRoute(RouteSyncRequest $request): bool
    {
        $this->requests[] = $request;
        $key = $request->serviceType.':'.($request->routeId ?? $request->reservationId);
        if (isset($this->keys[$key])) {
            return false;
        }
        $this->keys[$key] = true;

        return true;
    }
};
$backfillClock = new class implements ReservationClock
{
    public function now(): DateTimeImmutable
    {
        // 03:30 UTC is 23:30 the previous day in America/Santo_Domingo (UTC-4).
        return new DateTimeImmutable('2031-01-02T03:30:00Z');
    }
};
$backfill = new OperationsBackfill($backfillStore, $backfillSync, $backfillClock);
$firstRun = $backfill->syncActive('operator-a');
$secondRun = $backfill->syncActive('operator-a');
check($seenFromDate === '2031-01-01'
    && $firstRun === ['synced' => 2, 'excursions' => 1, 'transfers' => 1, 'skipped' => 1]
    && $secondRun === ['synced' => 0, 'excursions' => 0, 'transfers' => 0, 'skipped' => 1]
    && count($seenRequests) === 4
    && $seenRequests[0]->operationId === $seenRequests[2]->operationId
    && $seenRequests[1]->operationId === $seenRequests[3]->operationId
    && ! $seenRequests[0]->isCreate && $seenRequests[0]->changedFields === [] && $seenRequests[0]->supplierId === $otherId
    && ! $seenRequests[1]->isCreate && $seenRequests[1]->changedFields === [] && $seenRequests[1]->kind === TransferRouteKind::Local,
    'OperationsBackfill uses Santo Domingo today cutoff, skips missing audits, keeps deterministic operation IDs, and stays idempotent');

echo "Apollo reservations domain verified\n";
