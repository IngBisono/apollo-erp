<?php

declare(strict_types=1);

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Parties\Contracts\SupplierRead;
use Apollo\Platform\Documents\PdfPrinter;
use Apollo\Rates\Contracts\ExcursionRateOptions;
use Apollo\Rates\Contracts\ExcursionRateQuote;
use Apollo\Rates\Contracts\ExcursionRateSearch;
use Apollo\Reservations\Application\ReservationCommand;
use Apollo\Reservations\Application\ReservationConflict;
use Apollo\Reservations\Application\ReservationFieldInvalid;
use Apollo\Reservations\Application\ReservationRestoreCommand;
use Apollo\Reservations\Application\Reservations;
use Apollo\Reservations\Application\ReservationStatusCommand;
use Apollo\Reservations\Application\ResolveExcursionRate;
use Apollo\Reservations\Application\VoucherLogos;
use Apollo\Reservations\Application\VoucherSettingsCommand;
use Apollo\Reservations\Contracts\RouteSyncRequest;
use Apollo\Reservations\Contracts\RouteWithdrawalCause;
use Apollo\Reservations\Contracts\TransferRouteKind;
use Apollo\Reservations\Domain\CalendarRange;
use Apollo\Reservations\Domain\ExcursionReservationInput;
use Apollo\Reservations\Domain\FrozenRate;
use Apollo\Reservations\Domain\OperationalStatusProjection;
use Apollo\Reservations\Domain\RateChoice;
use Apollo\Reservations\Domain\ReservationHeaderInput;
use Apollo\Reservations\Domain\ReservationRouteInput;
use Apollo\Reservations\Domain\ReservationSchedule;
use Apollo\Reservations\Domain\ReservationSearch;
use Apollo\Reservations\Domain\ReservationStatus;
use Apollo\Reservations\Domain\ReservationText;
use Apollo\Reservations\Domain\SearchCriterion;
use Apollo\Reservations\Domain\VoucherBrand;
use Apollo\Reservations\Domain\VoucherProjection;
use Apollo\Reservations\Infrastructure\ConfiguredVoucherDefaults;
use Apollo\Reservations\Infrastructure\DompdfVoucherRenderer;
use Apollo\Reservations\Infrastructure\GdVoucherLogos;
use Apollo\Reservations\Interfaces\HandlesReservationRequests;
use Apollo\Reservations\Interfaces\ReservationController;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Http\Request;

require dirname(__DIR__).'/identity/support.php';
require dirname(__DIR__).'/core/pdf-pages.php';

$loader->addPsr4('Apollo\\Platform\\', $root.'/modules/Apollo/Platform/src');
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
    'id'          => $id, 'revision' => 1, 'amount' => '50.00', 'child_amount' => $child, 'infant_amount' => $infant,
    'charge_unit' => 'person', 'currency' => 'USD', 'vehicle' => 'SUV', 'max_passengers' => 9,
], ...$ages);
check($aged('20.50', '0.00', 2, 2, 1)->total === '141.00' && $aged('20.50', '0.00', 2, 2, 1)->rate['child_amount'] === '20.50', 'Declared ages are charged and frozen');
check($aged('20.50', '0.00', 0, 0, 1)->total === '0.00' && $aged('20.50', '0.00', 0, 0, 1)->totalStatus === 'calculated', 'A free total is a calculated amount');
check($aged(null, '0.00', 2, 1, 0)->total === null && $aged(null, '0.00', 2, 1, 0)->totalStatus === 'rule_pending', 'An undeclared child amount is never estimated');

$voucherCompany = [
    'trade_name' => 'Agencia de Ejemplo', 'legal_name' => 'Agencia de Ejemplo, S.R.L.', 'tax_id' => '000-00000-0',
    'address'    => 'Calle de Ejemplo 1', 'phone' => '809-555-0100', 'email' => 'reservas@example.invalid', 'website' => 'www.example.invalid',
];
$voucherContext = [
    'created_by_name'     => 'Usuaria Sintética',
    'created_at'          => '2026-12-01T09:15:00-04:00',
    'representative_name' => 'Representante Sintético',
    'zones'               => ['0.destination' => 'Zona Costa'],
];
$voucher = VoucherProjection::fromReservation([
    'id'                     => $id,
    'code'                   => 'R-000001',
    'revision'               => 2,
    'branch_id'              => 'branch-a',
    'holder_name'            => 'Ana María Pérez',
    'email'                  => 'private-email@example.invalid',
    'phone'                  => '809-555-0199',
    'language'               => 'es',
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
], $voucherContext, $voucherCompany, ['Synthetic guidance']);
$expectedVoucherKeys = ['adults', 'agency_name', 'agency_reference', 'children', 'code', 'company', 'created_at', 'created_by_name', 'holder_email', 'holder_name', 'holder_phone', 'infants', 'instructions', 'language', 'members', 'public_notes', 'revision', 'routes', 'status', 'type'];
$voucherKeys = array_keys($voucher);
sort($voucherKeys);
check($voucherKeys === $expectedVoucherKeys, 'Voucher matches exact allowlist keys');
$routeKeys = array_keys($voucher['routes'][0]);
sort($routeKeys);
check($routeKeys === ['destination_name', 'destination_zone_name', 'flight', 'flight_departure_at', 'kind', 'lead_name', 'mode', 'origin_name', 'origin_zone_name', 'passengers', 'scheduled_at'], 'Voucher route matches exact allowlist keys');
$encodedVoucher = json_encode($voucher, JSON_THROW_ON_ERROR);
check(! str_contains($encodedVoucher, 'INTERNAL-SENTINEL-SECRET')
    && ! str_contains($encodedVoucher, '50.00')
    && ! str_contains($encodedVoucher, 'Ignored Agency')
    && ! str_contains($encodedVoucher, 'IGNORED-REF')
    && ! str_contains($encodedVoucher, $id)
    && ! str_contains($encodedVoucher, $otherId), 'Voucher leaks no private, commercial or internal values');

// The PDF prints exactly the projection, escaped, in the declared language and without splitting cards.
$renderer = new DompdfVoucherRenderer(new PdfPrinter(sys_get_temp_dir()));
$print = static function (array $changes = [], ?string $logo = null) use ($renderer, $voucher): array {
    $pdf = $renderer->render([...$voucher, ...$changes], $logo);

    return [$pdf, pdfPages($pdf)];
};
[$pdf, $pages] = $print(['holder_name' => 'Íñigo Muñoz <script>alert(1)</script> &amp; "Cía"', 'public_notes' => "Línea uno\nLínea <b>dos</b> <img src=\"file:///etc/passwd\">"]);
check(count($pages) === 1 && str_contains($pdf, '/Lang (es-DO)') && str_contains($pdf, '/DisplayDocTitle true')
    && ! preg_match('~/JavaScript|/OpenAction|/URI|/EmbeddedFile~', $pdf), 'A short voucher is one page with a title, a language and nothing active');
$plain = static fn (string $text): string => (string) preg_replace('/\\s+/u', '', $text);
foreach (['Reserva de Traslado', 'R-000001', 'Por: Usuaria Sintética', '1 dic 2026 · 09:15', 'Íñigo Muñoz <script>alert(1)</script> &amp; "Cía"',
    '809-555-0199', 'private-email@example.invalid', 'Pasajeros 2 adultos Idiomas', 'Español', 'Rutas (1)', '✈ Llegada', 'Privado', 'PUJ Airport',
    'Synthetic Lodging', 'Zona Costa', '19 dic 2026 · 23:59', 'AA100', 'Synthetic guidance', 'Línea <b>dos</b> <img src="file:///etc/passwd">',
    'RNC: 000-00000-0', 'www.example.invalid'] as $text) {
    check(str_contains($plain($pages[0]), $plain($text)), 'The PDF prints: '.$text);
}
check(! str_contains($pages[0], '50.00') && ! str_contains($pages[0], 'INTERNAL') && ! str_contains($pages[0], 'Ignored Agency'), 'The PDF prints nothing outside the allowlist');

$route = $voucher['routes'][0];
$departure = [...$route, 'kind' => 'departure', 'flight' => 'AA101', 'flight_departure_at' => '2026-12-20T18:05:00-04:00'];
[, $pages] = $print(['routes' => array_map(static fn (int $i): array => [...($i % 2 ? $departure : $route), 'origin_name' => "Inicio $i", 'destination_name' => "Final $i"], range(1, 20))]);
foreach (range(1, 20) as $i) {
    $page = array_values(array_filter($pages, static fn (string $text): bool => (bool) preg_match("/Inicio $i\\b/", $text)));
    check(count($page) === 1 && preg_match("/Inicio $i\\b.*?Final $i\\b.*?AA10[01]/s", $page[0]) === 1, 'A route card is never split: '.$i);
}
check(str_contains(implode($pages), 'Rutas (20)') && str_contains($plain($pages[0]), $plain('20 dic 2026 · 18:05')) && str_contains($pages[1], 'R-000001 · Página 2 de '.count($pages)), 'Long vouchers number their pages');

// A route says who is in charge and how many travel only when it differs from the header.
$travelers = static fn (array $overrides): array => VoucherProjection::fromReservation([
    ...$voucher, 'email' => null, 'phone' => null, 'internal_notes' => 'INTERNAL-SENTINEL-SECRET', 'routes' => [[...$route, ...$overrides, 'supplier_name' => 'PROVEEDOR-SECRETO', 'total' => '50.00']],
], $voucherContext, $voucherCompany, []);
foreach ([
    'nothing'                    => [[], null, null],
    'the same values'            => [['lead_name' => 'Ana María Pérez', 'adults' => 2, 'children' => 0, 'infants' => 0], null, null],
    'only the person in charge'  => [['lead_name' => 'Luis Ruta'], 'Luis Ruta', null],
    'only the passengers'        => [['adults' => 1, 'children' => 1], null, ['adults' => 1, 'children' => 1, 'infants' => 0]],
    'the person and the numbers' => [['lead_name' => 'Luis Ruta', 'infants' => 2], 'Luis Ruta', ['adults' => 2, 'children' => 0, 'infants' => 2]],
] as $case => [$overrides, $lead, $passengers]) {
    $changed = $travelers([...array_fill_keys(['lead_name', 'adults', 'children', 'infants'], null), ...$overrides]);
    check($changed['routes'][0]['lead_name'] === $lead && $changed['routes'][0]['passengers'] === $passengers, 'The route projects what it changes: '.$case);
    $text = $plain(implode(pdfPages($renderer->render($changed, null))));
    check(str_contains($text, 'EncargadoLuisRuta') === ($lead !== null) && substr_count($text, 'Pasajeros') === ($passengers === null ? 1 : 2)
        && ! preg_match('/SECRET|50\.00/', $text.json_encode($changed, JSON_THROW_ON_ERROR)), 'The PDF prints what the route changes and nothing internal: '.$case);
}
foreach ([[1, 0, 0, '1adulto'], [2, 1, 0, '2adultos·1niño'], [1, 2, 1, '1adulto·2niños·1infante'], [0, 1, 2, '1niño·2infantes']] as [$adults, $children, $infants, $expected]) {
    [, $pages] = $print(['adults' => $adults, 'children' => $children, 'infants' => $infants]);
    check(str_contains($plain($pages[0]), 'Pasajeros'.$expected.'Idiomas'), 'Passengers are counted without zeros: '.$expected);
}

$names = array_map(static fn (int $i): string => "Miembro $i Ñáñez", range(1, 200));
[, $pages] = $print(['members' => $names]);
check(array_filter($names, static fn (string $name): bool => ! str_contains(implode(' ', $pages), $name)) === [], 'All 200 members are printed');
$note = mb_substr(str_repeat('Nota pública con eñes y tildes. ', 70), 0, 1996).' FIN';
[, $pages] = $print(['public_notes' => $note]);
check(substr_count($plain(implode($pages)), $plain('Nota pública con eñes y tildes.')) === 62 && str_contains(implode($pages), 'FIN')
    && count(array_filter($pages, static fn (string $text): bool => str_contains($text, 'Nota pública'))) === 1, 'A note of 2000 characters stays whole');
[, $pages] = $print(['members' => [], 'holder_phone' => null, 'holder_email' => null, 'language' => null, 'created_by_name' => null]);
check(substr_count($pages[0], '—') >= 7, 'Empty details are printed as a dash');

$excursionVoucher = VoucherProjection::fromReservation([
    'type'      => 'excursion', 'code' => 'R-000002', 'status' => 'active', 'revision' => 1, 'holder_name' => 'Ana Sintética', 'email' => null, 'phone' => '809-555-0198',
    'language'  => null, 'members' => [], 'adults' => 1, 'children' => 0, 'infants' => 0, 'public_notes' => null, 'internal_notes' => 'INTERNAL-SENTINEL-SECRET', 'source' => 'office',
    'excursion' => [
        'excursion_name' => 'Isla Sintética', 'service_date' => '2027-02-10', 'shift_name' => 'Mañana', 'shift_time' => '08:00', 'supplier_id' => $otherId,
        'supplier_name'  => 'PROVEEDOR-SECRETO', 'details' => 'DETALLES-SECRETOS', 'total' => '50.00',
        'pickup'         => ['time' => null, 'location' => 'Recepción', 'instructions' => null, 'pending' => true, 'configuration_id' => $id],
    ],
], [...$voucherContext, 'zones' => ['pickup' => 'Zona Norte']], $voucherCompany, ['Synthetic guidance']);
$pages = pdfPages($renderer->render($excursionVoucher, null));
foreach (['Reserva de Excursión', 'Isla Sintética', '10 feb 2027', 'Mañana · 08:00', 'Recepción', 'Zona Norte', 'Datos del vendedor', 'Representante Sintético', 'N.º de ticket'] as $text) {
    check(str_contains($plain($pages[0]), $plain($text)), 'The excursion PDF prints: '.$text);
}
check(array_keys($excursionVoucher['excursion']) === ['excursion_name', 'service_date', 'shift_name', 'shift_time', 'pickup', 'seller']
    && array_keys($excursionVoucher['excursion']['pickup']) === ['time', 'location', 'zone_name', 'instructions', 'pending']
    && ! isset($excursionVoucher['routes']), 'Excursion voucher projects only public service, pickup and seller fields');
check(! preg_match('/SECRET|50\.00|'.$id.'|'.$otherId.'/', $pages[0].json_encode($excursionVoucher, JSON_THROW_ON_ERROR)), 'An excursion voucher never carries supplier, details, price or IDs');

// The logo is optional, recognized by its content, trimmed and embedded.
$logoPath = (string) tempnam(sys_get_temp_dir(), 'apollo-logo');
$image = static function (int $width, int $height, ?Closure $encode = null): string {
    $image = imagecreate($width, $height);
    imagecolorallocate($image, 255, 255, 255);
    imagefilledrectangle($image, intdiv($width, 4), intdiv($height, 4), intdiv($width * 3, 4) - 1, intdiv($height * 3, 4) - 1, (int) imagecolorallocate($image, 20, 80, 120));
    ob_start();
    ($encode ?? imagepng(...))($image);

    return (string) ob_get_clean();
};
$logos = new GdVoucherLogos;
$size = static fn (?string $bytes): array => array_slice((array) getimagesizefromstring((string) $bytes), 0, 3);
$logo = (string) $logos->normalize($image(200, 80));
check($size($logo) === [100, 40, IMAGETYPE_PNG], 'The logo loses its empty margins');
check($size($logos->normalize($image(1600, 800)))[0] === 320 && $size($logos->normalize($image(100, 4000))) === [8, 320, IMAGETYPE_PNG], 'The logo is reduced to print size in both directions');
$jpeg = $image(400, 200, static fn (GdImage $image): bool => imagejpeg($image, null, 95));
check($size($jpeg)[2] === IMAGETYPE_JPEG && $size($logos->normalize($jpeg.'<?php PRIVATE-PAYLOAD'))[2] === IMAGETYPE_PNG
    && ! str_contains((string) $logos->normalize($jpeg.'<?php PRIVATE-PAYLOAD'), 'PRIVATE-PAYLOAD'), 'A JPEG is stored as a new PNG, never as the received file');
$oversized = $image(2001, 2000);
check($size($oversized) === [2001, 2000, IMAGETYPE_PNG] && $logos->normalize($oversized) === null, 'A logo over four million pixels is not decoded');
check($logos->normalize($image(200, 80).str_repeat("\0", VoucherLogos::MAX_BYTES)) === null, 'A logo over five megabytes is rejected');
foreach (['<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>', $image(20, 20, imagegif(...)), $image(20, 20, static fn (GdImage $image): bool => imagepalettetotruecolor($image) && imagewebp($image)), substr($image(200, 80), 0, 40), ''] as $file) {
    check($logos->normalize($file) === null, 'Only a complete PNG or JPEG is a logo');
}
check(str_contains($print([], $logo)[0], '/Subtype /Image') && ! str_contains($pdf, '/Subtype /Image'), 'The logo is embedded only when there is one');

$settings = require $root.'/modules/Apollo/Reservations/config/voucher.php';
$defaults = static fn (?string $path): ConfiguredVoucherDefaults => new ConfiguredVoucherDefaults([...$settings, 'phone' => '809-555-0142', 'logo_path' => $path], $logos);
try {
    file_put_contents($logoPath, $image(200, 80));
    check($defaults($logoPath)->logo() === $logo && $defaults($logoPath.'-missing')->logo() === null && $defaults(null)->logo() === null, 'Without a readable file there is no configured logo');
} finally {
    unlink($logoPath);
}
$brand = $defaults(null)->brand();
check($brand->invalidField() === null, 'The values of the installation can be saved as they are');
foreach (['transfer', 'excursion'] as $type) {
    $texts = implode("\n", $brand->guidance($type));
    check(substr_count($texts, '809-555-0142') === 2 && ! str_contains($texts, '{') && str_contains($texts, 'aeropuerto') === ($type === 'transfer'), 'Guidance names the configured phone, and the airport only in transfers');
}
$changed = static fn (array $company = [], array $instructions = []): VoucherBrand => new VoucherBrand([...$brand->company, ...$company], [...$brand->instructions, ...$instructions]);
check($changed(['address' => '', 'email' => '', 'website' => ''], ['transfer' => ['{phone} y {phone}']])->invalidField() === null, 'Address, email and website are optional');
foreach ([
    [['trade_name' => ''], 'trade_name'], [['legal_name' => ' '], 'legal_name'], [['tax_id' => str_repeat('0', 41)], 'tax_id'], [['phone' => "809\n555"], 'phone'],
    [['email' => 'sin-arroba'], 'email'], [['website'    => "\t"], 'website'], [['address' => str_repeat('a', 201)], 'address'],
] as [$company, $field]) {
    check($changed($company)->invalidField() === 'company.'.$field, 'A company detail is checked: '.$field);
}
foreach ([[], array_fill(0, 13, 'Línea'), [''], ["Dos\nlíneas"], [str_repeat('a', 301)], ['Hola {name}'], ['{phone'], ['{{phone}}']] as $lines) {
    check($changed([], ['excursion' => $lines])->invalidField() === 'instructions.excursion', 'Guidance is a short list of plain lines with {phone} as its only marker');
}
$fullest = array_fill(0, VoucherBrand::MAX_LINES, mb_substr(str_repeat('Indicación W ', 30), 0, VoucherBrand::MAX_LINE_LENGTH - 4).' FIN');
[, $pages] = $print(['instructions' => $changed([], ['transfer' => $fullest])->guidance('transfer')]);
check(count(array_filter($pages, static fn (string $text): bool => substr_count($text, 'FIN') === VoucherBrand::MAX_LINES)) === 1 && count($pages) <= 2, 'The longest guidance allowed stays in one page');

$settingsCommand = static fn (array $changes = []): VoucherSettingsCommand => new VoucherSettingsCommand(...[
    'operationId' => $id, 'expectedRevision' => 0, 'brand' => $brand, 'logo' => null, 'removeLogo' => false, ...$changes,
]);
$fingerprints = array_map(static fn (array $changes): string => $settingsCommand($changes)->fingerprint(), [
    [], ['expectedRevision' => 1], ['brand' => $changed(['phone' => '809-555-0100'])], ['logo' => 'A'], ['logo' => 'B'], ['removeLogo' => true],
]);
check(count(array_unique($fingerprints)) === 6 && $settingsCommand()->fingerprint() === $fingerprints[0], 'Every part of the intent of a save is compared on replay');
fails(fn () => $settingsCommand(['logo' => 'A', 'removeLogo' => true]), InvalidArgumentException::class);
fails(fn () => $settingsCommand(['brand' => $changed(['phone' => ''])]), ReservationFieldInvalid::class);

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

$departure = static fn (?string $flightDeparture, bool $sent = true): ReservationRouteInput => new ReservationRouteInput(
    $id, $otherId, ReservationText::parseInstant('2031-01-01T10:00:00-04:00'), 'private', 'AA1', RateChoice::pending(),
    flightDepartureAt: $flightDeparture === null ? null : ReservationText::parseInstant($flightDeparture), hasFlightDeparture: $sent,
);
check($departure('2031-01-01T14:00:00Z')->flightDepartureAt !== null, 'A flight may depart at the pickup instant');
foreach (['2031-01-01T09:59:59-04:00', '2100-01-01T04:00:00Z'] as $invalidDeparture) {
    fails(fn () => $departure($invalidDeparture), InvalidArgumentException::class);
}
check(! array_key_exists('flight_departure_at', $departure(null)->fingerprintData()), 'Requests recorded before the flight departure keep their fingerprint');
check($departure('2031-01-01T13:00:00-04:00')->fingerprintData()['flight_departure_at'] === '2031-01-01T17:00:00.000000+00:00', 'Flight departure takes part in the fingerprint');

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
    'id'            => $id, 'revision' => 1, 'shift_id' => null, 'charge_unit' => 'person', 'currency' => 'USD', 'amount' => '80.00', 'child_amount' => null,
    'infant_amount' => null, 'max_passengers' => null, 'unit_name' => null, 'unit_capacity' => null,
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

$statusReservation = [...$voucher, 'email' => null, 'phone' => null];
foreach (['active', 'suspended', 'cancelled'] as $status) {
    $statusVoucher = VoucherProjection::fromReservation([...$statusReservation, 'status' => $status, 'status_reason' => 'Private status reason'], $voucherContext, $voucherCompany, []);
    check($statusVoucher['status'] === $status && ! str_contains(json_encode($statusVoucher, JSON_THROW_ON_ERROR), 'Private status reason'),
        'Voucher exposes the status without its internal reason');
}
check(VoucherProjection::fromReservation(array_diff_key($statusReservation, ['status' => null]), $voucherContext, $voucherCompany, [])['status'] === 'active', 'Voucher defaults earlier reservations to active');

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

$transferOps = OperationalStatusProjection::forReservation([
    'id'     => $id,
    'type'   => 'transfer',
    'routes' => [['id' => $id], ['id' => $otherId]],
], [
    $id => ['mission' => 'open', 'planning_status' => 'assigned', 'execution_status' => 'no_show'],
]);
check($transferOps === [
    'reservation_id' => $id,
    'type'           => 'transfer',
    'routes'         => [
        ['route_id' => $id, 'operational' => ['mission' => 'open', 'planning_status' => 'assigned', 'execution_status' => 'no_show']],
        ['route_id' => $otherId, 'operational' => OperationalStatusProjection::NO_MISSION],
    ],
], 'OperationalStatusProjection formats multi-route transfer statuses and falls back to NO_MISSION');
$excursionOps = OperationalStatusProjection::forReservation([
    'id'   => $id,
    'type' => 'excursion',
], [
    $id => ['mission' => 'withdrawn', 'planning_status' => 'assigned', 'execution_status' => 'pending'],
]);
check($excursionOps === [
    'reservation_id' => $id,
    'type'           => 'excursion',
    'operational'    => ['mission' => 'withdrawn', 'planning_status' => 'assigned', 'execution_status' => 'pending'],
], 'OperationalStatusProjection formats excursion status without private fields');

$app = require $root.'/apps/apollo/bootstrap.php';
$app->make(Kernel::class)->bootstrap();
$reservationController = $app->make(ReservationController::class);
$reservationRequest = static fn (array $payload): Request => Request::create(
    '/api/apollo/v1/reservations', 'POST', [], [], [],
    ['CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json'],
    json_encode($payload, JSON_THROW_ON_ERROR),
);
$baseReservation = [
    'operation_id' => $id, 'expected_revision' => 0, 'holder_name' => 'Synthetic holder',
    'adults'       => 1, 'children' => 0, 'infants' => 0, 'source' => 'office',
    'routes'       => [['origin_id' => $id, 'destination_id' => $otherId, 'scheduled_at' => '2030-01-15T14:30:00-04:00', 'mode' => 'private', 'rate' => ['choice' => 'pending']]],
];
foreach ([
    [...$baseReservation, 'holder_name' => new stdClass],
    [...$baseReservation, 'members' => [new stdClass]],
    [...$baseReservation, 'routes' => [['origin_id' => $id, 'destination_id' => $otherId, 'scheduled_at' => new stdClass, 'mode' => 'private', 'rate' => ['choice' => 'pending']]]],
    [
        'operation_id' => $id, 'expected_revision' => 0, 'holder_name' => 'Synthetic holder', 'email' => 'excursion@example.invalid',
        'adults'       => 1, 'children' => 0, 'infants' => 0, 'source' => 'office', 'type' => 'excursion',
        'excursion'    => ['excursion_id' => $id, 'service_date' => '2031-01-01', 'shift_id' => $otherId, 'pickup' => ['time' => null, 'location' => new stdClass], 'rate' => ['choice' => 'pending']],
    ],
] as $badPayload) {
    $badResponse = $reservationController->change($reservationRequest($badPayload));
    check($badResponse->getStatusCode() === 422 && ($badResponse->getData(true)['error']['code'] ?? null) === 'validation_failed',
        'Unexpected object field in a reservation command returns 422');
}
$reservationHandler = new class
{
    use HandlesReservationRequests { validate as public; }
};
$excursionObj = new stdClass;
$validatedReservation = $reservationHandler->validate(['excursion' => $excursionObj], ['excursion' => ['required']]);
check($validatedReservation['excursion'] === $excursionObj, 'Explicit nested object rules remain accepted');

echo "Apollo reservations domain verified\n";
