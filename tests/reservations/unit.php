<?php

declare(strict_types=1);

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Parties\Contracts\SupplierRead;
use Apollo\Reservations\Application\OperationsBackfill;
use Apollo\Reservations\Application\ReservationCommand;
use Apollo\Reservations\Application\ReservationFieldInvalid;
use Apollo\Reservations\Application\ReservationRestoreCommand;
use Apollo\Reservations\Application\Reservations;
use Apollo\Reservations\Application\ReservationStatusCommand;
use Apollo\Reservations\Application\ReservationStore;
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
use Apollo\Reservations\Domain\TransferTotalCalculator;
use Apollo\Reservations\Domain\VoucherProjection;

require dirname(__DIR__).'/identity/support.php';
$loader->addPsr4('Apollo\\Reservations\\', $root.'/modules/Apollo/Reservations/src');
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

// Exact fixed-point decimal pricing without float.
check(TransferTotalCalculator::calculate('service', '45.00', 0, 2, 1) === ['total' => '45.00', 'total_status' => 'calculated'], 'Service rate total');
check(TransferTotalCalculator::calculate('person', '12.34', 3, 0, 0) === ['total' => '37.02', 'total_status' => 'calculated'], 'Person rate adults only');
check(TransferTotalCalculator::calculate('person', '9999999999.99', 999, 0, 0) === ['total' => '9989999999990.01', 'total_status' => 'calculated'], 'Exact large integer multiplication without float');
check(TransferTotalCalculator::calculate('person', '12.34', 2, 1, 0) === ['total' => null, 'total_status' => 'rule_pending'], 'Person rate with children is rule_pending');
check(TransferTotalCalculator::calculate('person', '12.34', 2, 0, 1) === ['total' => null, 'total_status' => 'rule_pending'], 'Person rate with infants is rule_pending');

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
    'charge_unit'    => 'service',
    'currency'       => 'USD',
    'vehicle'        => 'SUV',
    'max_passengers' => 4,
], 2, 0, 0);
check($frozen->total === '50.00' && $frozen->totalStatus === 'calculated', 'Frozen rate computes total');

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
