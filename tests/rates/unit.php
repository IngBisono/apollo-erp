<?php

declare(strict_types=1);

use Apollo\Rates\Application\ExcursionRateCommand;
use Apollo\Rates\Application\SupplierRateCommand;
use Apollo\Rates\Application\TransferRateCommand;
use Apollo\Rates\Contracts\ExcursionRateQuote;
use Apollo\Rates\Contracts\ExcursionRateSearch;
use Apollo\Rates\Contracts\SupplierExcursionSearch;
use Apollo\Rates\Contracts\SupplierTransferSearch;
use Apollo\Rates\Contracts\TransferRateQuote;
use Apollo\Rates\Contracts\TransferRateSearch;
use Apollo\Rates\Domain\ExcursionTerms;
use Apollo\Rates\Domain\RatePriority;
use Apollo\Rates\Domain\SupplierTerms;
use Apollo\Rates\Domain\TransferTerms;
use Apollo\Rates\Interfaces\HandlesRateRequests;
use Apollo\Rates\Interfaces\TransferRateController;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Http\Request;

require dirname(__DIR__).'/identity/support.php';
$loader->addPsr4('Apollo\\Rates\\', $root.'/modules/Apollo/Rates/src');

$id = '00000000-0000-4000-8000-000000000013';
$terms = fn (string $amount, ?string $end = '2030-03-02', bool $bothDirections = false): TransferTerms => new TransferTerms(
    $id, $id, 'private', 'SUV', 4, 'service', 'USD', $amount, '2030-03-01', $end, null, true, $bothDirections,
);
foreach (['0.10', '9999999999.99'] as $amount) {
    check($terms($amount)->fields()['amount'] === $amount, 'Exact fixed-point string');
}
check($terms('10.00', '2030-03-02', false)->fields()['applies_both_directions'] === false, 'Default direction is one-way');
check($terms('10.00', '2030-03-02', true)->fields()['applies_both_directions'] === true, 'Bidirectional flag recorded in terms');
foreach (['0.00', '-0.10', '1e2', '01.00', '45', '10000000000.00'] as $invalid) {
    fails(fn () => $terms($invalid), InvalidArgumentException::class);
}
fails(fn () => $terms('2.50', '2030-03-01'), InvalidArgumentException::class);
fails(fn () => $terms('2.50', '2030-02-29'), InvalidArgumentException::class);
fails(fn () => new TransferRateSearch($id, $id, '2030-03-01', 'private', 0), InvalidArgumentException::class);
fails(fn () => new TransferRateSearch($id, $id, "2030-03-01\0", 'private', 4), InvalidArgumentException::class);
fails(fn () => new TransferRateSearch($id, $id, '2030-03-01', 'private', 4, null, 'local'), InvalidArgumentException::class);
check((new TransferRateSearch($id, $id, '2030-03-01', 'private', 4))->direction === TransferRateSearch::DIRECTION_ARRIVAL, 'Search defaults to arrival');
check((new TransferRateSearch($id, $id, '2030-03-01', 'private', 4, null, TransferRateSearch::DIRECTION_DEPARTURE))->direction === 'departure', 'Search accepts departure direction');
fails(fn () => new TransferTerms($id, $id, 'private', "SUV\u{0085}", 4, 'service', 'USD', '10.00', '2030-03-01', null, null, true), InvalidArgumentException::class);
$command = new TransferRateCommand($id, $id, 0, $terms('0.10'));
check($command->fingerprint() === '87234637b13ced8303fc914a467debd07f80d71edb0b86e48b143cfc58e0a550', 'One-way command preserves legacy fingerprint without applies_both_directions');
check($command->fingerprint() !== (new TransferRateCommand($id, $id, 0, $terms('0.11')))->fingerprint(), 'Amount is part of intent.');
check($command->fingerprint() !== (new TransferRateCommand($id, $id, 0, $terms('0.10', '2030-03-02', true)))->fingerprint(), 'applies_both_directions is part of intent.');

// Age amounts: undeclared, free and declared are three different states.
$person = fn (?string $child, ?string $infant, string $unit = 'person'): TransferTerms => new TransferTerms(
    $id, $id, 'shared', 'Bus', 40, $unit, 'USD', '20.00', '2030-03-01', null, null, true, false, $child, $infant,
);
check($person(null, '0.00')->fields()['child_amount'] === null && $person(null, '0.00')->fields()['infant_amount'] === '0.00', 'Undeclared and free are different');
foreach (['-1.00', '1', '00.00', '10000000000.00', "0.00\n"] as $invalid) {
    fails(fn () => $person($invalid, null), InvalidArgumentException::class);
}
fails(fn () => $person('5.00', null, 'service'), InvalidArgumentException::class);
fails(fn () => new TransferRateCommand($id, $id, 0, $person('5.00', null)), InvalidArgumentException::class);
$other = '00000000-0000-4000-8000-000000000014';
$unaware = new TransferRateCommand($id, $other, 1, $person(null, null));
$clears = new TransferRateCommand($id, $other, 1, $person(null, null), true);
$stored = ['child_amount' => '10.00', 'infant_amount' => '0.00'];
check($unaware->resolvedTerms($stored)->childAmount === '10.00' && $unaware->resolvedTerms($stored)->infantAmount === '0.00', 'An unaware client keeps the stored amounts');
check($clears->resolvedTerms($stored)->childAmount === null, 'An explicit null clears the amount');
check($unaware->fingerprint() !== $clears->fingerprint(), 'Keeping and clearing are different intents');
check((new TransferRateCommand($id, $other, 1, $person(null, null, 'service')))->resolvedTerms($stored)->childAmount === null, 'A service rate drops the age amounts');
check((new TransferRateCommand($id, $id, 0, $person(null, null)))->fingerprint() === (new TransferRateCommand($id, $id, 0, $person(null, null), true))->fingerprint(),
    'Creating without amounts has a single intent');

$excursion = fn (array $changes = []): ExcursionTerms => new ExcursionTerms(...array_values([...[
    'excursion' => $id, 'shift' => null, 'agency' => null, 'unit' => 'person', 'currency' => 'USD', 'amount' => '80.00', 'child' => null, 'infant' => null,
    'max'       => null, 'name' => null, 'capacity' => null, 'starts' => '2030-03-01', 'ends' => null, 'active' => true,
], ...$changes]));
foreach ([
    ['unit' => 'service'], ['amount'               => '0.00'], ['max' => 4], ['name' => 'Buggy'], ['capacity' => 2], ['shift' => 'x'], ['ends' => '2030-03-01'],
    ['unit' => 'group'], ['unit'                   => 'group', 'max' => 0], ['unit' => 'group', 'max' => 1000], ['unit' => 'group', 'max' => 4, 'child' => '1.00'],
    ['unit' => 'unit', 'name' => 'Buggy'], ['unit' => 'unit', 'capacity' => 2], ['unit' => 'unit', 'name' => ' ', 'capacity' => 2],
    ['unit' => 'unit', 'name' => 'Buggy', 'capacity' => 2, 'infant' => '0.00'],
] as $invalid) {
    fails(fn () => $excursion($invalid), InvalidArgumentException::class);
}
$fingerprint = fn (array $changes): string => (new ExcursionRateCommand($id, $id, 0, $excursion($changes)))->fingerprint();
check($fingerprint(['child' => '0.00']) !== $fingerprint([]), 'Free and undeclared are different intents');
foreach ([[-1, 2, 0], [0, 0, 0], [1000, 0, 0]] as [$adults, $children, $infants]) {
    fails(fn () => new ExcursionRateSearch($id, $id, '2030-03-01', $adults, $children, $infants), InvalidArgumentException::class);
}
foreach ([-1, 0, ExcursionRateQuote::MAX_UNITS + 1] as $units) {
    fails(fn () => new ExcursionRateSearch($id, $id, '2030-03-01', 2, 0, 0, null, $units), InvalidArgumentException::class);
}
check((new ExcursionRateSearch($id, $id, '2030-03-01', 2, 0, 0, null, ExcursionRateQuote::MAX_UNITS))->units === 2997, 'Search accepts the largest unit count');

// Golden quotes.
$rate = fn (array $changes = []): array => $excursion($changes)->fields();
$line = fn (string $concept, int $quantity, ?string $amount, ?string $subtotal): array => [
    'concept' => $concept, 'quantity' => $quantity, 'unit_amount' => $amount, 'subtotal' => $subtotal,
];
$quote = fn (array $lines, ?string $total): array => ['lines' => $lines, 'total' => $total, 'total_status' => $total === null ? 'rule_pending' : 'calculated'];
$buggy = $rate(['unit' => 'unit', 'name' => 'Buggy', 'capacity' => 2, 'amount' => '75.50']);
$group = $rate(['unit' => 'group', 'max' => 10, 'amount' => '500.00']);
foreach ([
    'Adults only'        => [$rate(), [2, 0, 0, null], $quote([$line('adult', 2, '80.00', '160.00')], '160.00')],
    'Every age declared' => [$rate(['child' => '40.05', 'infant' => '0.00']), [2, 3, 1, null],
        $quote([$line('adult', 2, '80.00', '160.00'), $line('child', 3, '40.05', '120.15'), $line('infant', 1, '0.00', '0.00')], '280.15')],
    'Undeclared child'   => [$rate(['infant' => '0.00']), [2, 1, 1, null],
        $quote([$line('adult', 2, '80.00', '160.00'), $line('child', 1, null, null), $line('infant', 1, '0.00', '0.00')], null)],
    'Undeclared infant'  => [$rate(['child' => '10.00']), [1, 0, 1, null], $quote([$line('adult', 1, '80.00', '80.00'), $line('infant', 1, null, null)], null)],
    'Free passengers'    => [$rate(['infant' => '0.00']), [0, 0, 2, null], $quote([$line('infant', 2, '0.00', '0.00')], '0.00')],
    'Group'              => [$group, [6, 3, 1, null], $quote([$line('group', 1, '500.00', '500.00')], '500.00')],
    'Exact unit'         => [$buggy, [2, 1, 1, null], $quote([$line('unit', 2, '75.50', '151.00')], '151.00')],
    'Partial unit'       => [$buggy, [3, 1, 1, null], $quote([$line('unit', 3, '75.50', '226.50')], '226.50')],
    'More units'         => [$buggy, [2, 0, 0, 4], $quote([$line('unit', 4, '75.50', '302.00')], '302.00')],
    'Exact cents'        => [$rate(['amount' => '0.10']), [3, 0, 0, null], $quote([$line('adult', 3, '0.10', '0.30')], '0.30')],
    'Largest amounts'    => [$rate(['amount' => '9999999999.99', 'child' => '9999999999.99', 'infant' => '9999999999.99']), [999, 999, 999, null],
        $quote(array_map(fn (string $age): array => $line($age, 999, '9999999999.99', '9989999999990.01'), ['adult', 'child', 'infant']), '29969999999970.03')],
] as $case => [$input, $quantities, $expected]) {
    check(ExcursionRateQuote::calculate($input, ...$quantities) === $expected, 'Golden quote: '.$case);
    check(ExcursionRateQuote::calculate(array_reverse($input, true), ...$quantities) === $expected, 'Quote does not depend on field order: '.$case);
}
foreach ([[$rate(), 0, 0, 0], [$rate(), -1, 2, 0], [$rate(), 1, 0, 0, 1], [$group, 11, 0, 0], [$group, 2, 0, 0, 1], [$buggy, 3, 0, 0, 1], [$buggy, 2, 0, 0, 0],
    [$rate(), PHP_INT_MAX, 1, 0], [$rate(), intdiv(PHP_INT_MAX, 100), 0, 0], [$buggy, 1, 0, 0, PHP_INT_MAX]] as $invalid) {
    fails(fn () => ExcursionRateQuote::calculate(...$invalid), InvalidArgumentException::class);
}

// Transfer quotes share the money rule of the excursion ones.
$transferRate = fn (string $unit, string $adult, ?string $child = null, ?string $infant = null): array => ['charge_unit' => $unit, 'amount' => $adult, 'child_amount' => $child, 'infant_amount' => $infant];
foreach ([
    'Service'           => [$transferRate('service', '45.00'), [0, 2, 1], $quote([$line('service', 1, '45.00', '45.00')], '45.00')],
    'Adults only'       => [$transferRate('person', '12.34'), [3, 0, 0], $quote([$line('adult', 3, '12.34', '37.02')], '37.02')],
    'Declared ages'     => [$transferRate('person', '12.34', '6.17', '0.00'), [2, 3, 1],
        $quote([$line('adult', 2, '12.34', '24.68'), $line('child', 3, '6.17', '18.51'), $line('infant', 1, '0.00', '0.00')], '43.19')],
    'Undeclared child'  => [$transferRate('person', '12.34', null, '0.00'), [2, 1, 0], $quote([$line('adult', 2, '12.34', '24.68'), $line('child', 1, null, null)], null)],
    'Undeclared infant' => [$transferRate('person', '12.34', '6.17'), [2, 0, 1], $quote([$line('adult', 2, '12.34', '24.68'), $line('infant', 1, null, null)], null)],
    'Free passengers'   => [$transferRate('person', '12.34', null, '0.00'), [0, 0, 2], $quote([$line('infant', 2, '0.00', '0.00')], '0.00')],
    'Largest adults'    => [$transferRate('person', '9999999999.99'), [999, 0, 0], $quote([$line('adult', 999, '9999999999.99', '9989999999990.01')], '9989999999990.01')],
] as $case => [$input, $quantities, $expected]) {
    check(TransferRateQuote::calculate($input, ...$quantities) === $expected, 'Golden transfer quote: '.$case);
}
foreach ([[$transferRate('service', '45.00'), 0, 0, 0], [$transferRate('person', '45.00'), -1, 2, 0], [$transferRate('group', '45.00'), 1, 0, 0],
    [$transferRate('person', '45.000'), 1, 0, 0]] as $invalid) {
    fails(fn () => TransferRateQuote::calculate(...$invalid), InvalidArgumentException::class);
}

// Properties over a fixed pseudo-random sample.
mt_srand(20261225);
$cents = fn (string $amount): int => (int) str_replace('.', '', $amount);
$amount = fn (int $minimum): string => sprintf('%d.%02d', mt_rand($minimum, 5000), mt_rand(0, 99));
for ($i = 0; $i < 500; $i++) {
    $ages = [mt_rand(1, 30), mt_rand(0, 30), mt_rand(0, 30)];
    $sample = $rate(['amount' => $amount(1), 'child' => $amount(0), 'infant' => $amount(0)]);
    $result = ExcursionRateQuote::calculate($sample, ...$ages);
    check(TransferRateQuote::calculate($sample, ...$ages) === $result, 'A person rate costs the same in transfers and excursions');
    check($cents($result['total']) === array_sum(array_map(fn (array $entry): int => $cents($entry['subtotal']), $result['lines'])), 'Total is the sum of its lines');
    check(array_sum(array_column($result['lines'], 'quantity')) === array_sum($ages), 'Every passenger is in the breakdown');
    foreach ([0, 1, 2] as $age) {
        $more = $ages;
        $more[$age]++;
        check($cents(ExcursionRateQuote::calculate($sample, ...$more)['total']) >= $cents($result['total']), 'More passengers never make a person rate cheaper');
    }
    $capacity = mt_rand(1, 12);
    $units = ExcursionRateQuote::calculate($rate(['unit' => 'unit', 'name' => 'Van', 'capacity' => $capacity]), ...$ages)['lines'][0]['quantity'];
    check($units * $capacity >= array_sum($ages) && ($units - 1) * $capacity < array_sum($ages), 'Fewest units that carry everyone');
}

// Precedence does not depend on the order of the candidates.
$candidate = fn (string $key, ?string $agency, string $currency, ?string $shift, string $unit = 'person', ?string $name = null): array => ['id' => $key, 'charge_unit' => $unit, 'normalized_unit_name' => $name, 'agency_id' => $agency, 'currency' => $currency, 'shift_id' => $shift];
$candidates = [$candidate('general-usd', null, 'USD', null), $candidate('shift-usd', null, 'USD', 's'), $candidate('general-eur', null, 'EUR', null),
    $candidate('agency-usd', 'a', 'USD', null), $candidate('agency-shift-usd', 'a', 'USD', 's'), $candidate('agency-dop', 'a', 'DOP', null)];
foreach ([[$candidates, ['agency-dop', 'agency-shift-usd']], [array_slice($candidates, 0, 3), ['general-eur', 'shift-usd']], [[$candidates[0]], ['general-usd']], [[], []]] as [$input, $expected]) {
    for ($i = 0; $i < 20; $i++) {
        shuffle($input);
        $selected = array_column(RatePriority::forShift(RatePriority::forBuyer($input)), 'id');
        sort($selected);
        check($selected === $expected, 'Buyer first, then shift within the same buyer and currency');
    }
}
check(count(RatePriority::forShift($candidates)) === 4, 'A shift rate only hides rates of its own buyer and currency');
foreach (['person', 'group', 'unit'] as $general) {
    foreach (['person', 'group', 'unit'] as $specific) {
        $kept = array_column(RatePriority::forShift([$candidate('general', null, 'USD', null, $general), $candidate('shift', null, 'USD', 's', $specific)]), 'id');
        check($kept === ($general === $specific ? ['shift'] : ['general', 'shift']), 'A shift rate only hides rates with its own charge unit');
    }
}
$named = [$candidate('buggy', null, 'USD', null, 'unit', 'buggy'), $candidate('van', null, 'USD', null, 'unit', 'van'), $candidate('shift-buggy', null, 'USD', 's', 'unit', 'buggy')];
check(array_column(RatePriority::forShift($named), 'id') === ['van', 'shift-buggy'], 'A shift rate only hides rates of its own unit name');

// Supplier rates reuse the sale terms with the supplier in place of the agency.
$cost = fn (array $changes = [], string $supplier = '00000000-0000-4000-8000-000000000015'): SupplierTerms => new SupplierTerms($supplier, $excursion($changes));
check(! array_key_exists('agency_id', $cost()->fields()) && $cost()->fields()['supplier_id'] === '00000000-0000-4000-8000-000000000015', 'A cost names its supplier and never an agency');
check((new SupplierTerms($id, $terms('10.00')))->fields()['applies_both_directions'] === false, 'Transfer costs keep every sale term');
foreach ([['agency' => $id], ['currency' => 'EUR']] as $invalid) {
    fails(fn () => $cost($invalid), InvalidArgumentException::class);
}
fails(fn () => $cost([], 'x'), InvalidArgumentException::class);
check((new SupplierRateCommand($id, $id, 0, $cost()))->fingerprint() !== (new SupplierRateCommand($id, $id, 0, $cost([], $other)))->fingerprint(), 'The supplier is part of the intent');
foreach ([[-1, 2, 0], [0, 0, 0]] as $passengers) {
    fails(fn () => new SupplierTransferSearch($id, $id, $id, '2030-03-01', 'private', ...$passengers), InvalidArgumentException::class);
}
fails(fn () => new SupplierTransferSearch('x', $id, $id, '2030-03-01', 'private', 1, 0, 0), InvalidArgumentException::class);
fails(fn () => new SupplierExcursionSearch('x', $id, $id, '2030-03-01', 1, 0, 0), InvalidArgumentException::class);
check((new SupplierTransferSearch($id, $id, $id, '2030-03-01', 'private', 2, 1, 1))->service->passengers === 4, 'Every passenger takes a seat');
$requested = fn (?int $units): string => ExcursionRateQuote::forSearch($buggy, (new SupplierExcursionSearch($id, $id, $id, '2030-03-01', 3, 0, 0, $units, $units === null ? null : 'Buggy'))->service)['total'];
check([$requested(null), $requested(1), $requested(3)] === ['151.00', '151.00', '226.50'], 'Requested units only raise the minimum');
$sold = new SupplierExcursionSearch($id, $id, $id, '2030-03-01', 3, 0, 0, 3, ' Cuatrimotó  doble');
check($sold->sells('cuatrimoto doble') && ! $sold->sells('Buggy') && ! $sold->sells(null), 'Sold units only price rates of the same unit');
check(! (new SupplierExcursionSearch($id, $id, $id, '2030-03-01', 3, 0, 0))->sells('Buggy'), 'A sale without units matches no unit rate');
fails(fn () => new SupplierExcursionSearch($id, $id, $id, '2030-03-01', 3, 0, 0, 3), InvalidArgumentException::class);
$supplierRate = fn (string $key, ?string $shift, string $currency = 'USD'): array => ['id' => $key, 'charge_unit' => 'person', 'normalized_unit_name' => null, 'currency' => $currency, 'shift_id' => $shift];
check(array_column(RatePriority::forShift([$supplierRate('all', null), $supplierRate('shift', 's')]), 'id') === ['shift'], 'A supplier shift rate hides its all-shift rate');
check(count(RatePriority::forShift([$supplierRate('all', null, 'DOP'), $supplierRate('shift', 's')])) === 2, 'The sale rule does not decide between currencies');

$app = require $root.'/apps/apollo/bootstrap.php';
$app->make(Kernel::class)->bootstrap();
$rateController = $app->make(TransferRateController::class);
$rateRequest = static fn (array $payload): Request => Request::create(
    '/api/apollo/v1/rates/transfers', 'POST', [], [], [],
    ['CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json'],
    json_encode($payload, JSON_THROW_ON_ERROR),
);
$badRateResponse = $rateController->change($rateRequest([
    'operation_id'            => $id, 'expected_revision' => 0, 'origin_id' => $id, 'zone_id' => $id,
    'mode'                    => 'private', 'vehicle' => new stdClass, 'max_passengers' => 4, 'charge_unit' => 'service',
    'currency'                => 'USD', 'amount' => '10.00', 'starts_on' => '2030-03-01', 'ends_on' => null,
    'agency_id'               => null, 'active' => true, 'applies_both_directions' => false,
]));
check($badRateResponse->getStatusCode() === 422 && ($badRateResponse->getData(true)['error']['code'] ?? null) === 'validation_failed',
    'Unexpected object field in a rate command returns 422');
$rateHandler = new class
{
    use HandlesRateRequests { command as public;
        validate as public; }
};
$parsedRate = $rateHandler->command($rateRequest(['vehicle' => 'SUV']), ['vehicle' => ['required', 'string', 'max:40']]);
check($parsedRate === ['vehicle' => 'SUV'], 'Valid scalar rate command remains accepted');

echo "Apollo transfer rates domain verified\n";
