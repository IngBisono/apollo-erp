<?php

declare(strict_types=1);

use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\FinanceNotFound;
use Apollo\Finance\Application\Invoices;
use Apollo\Finance\Domain\AccountingMonth;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\Fortnight;
use Apollo\Finance\Domain\InvoiceRequest;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Parties\Application\PartnerDirectory;
use Apollo\Parties\Application\PartyStore;
use Apollo\Parties\Domain\PartnerDetails;
use Apollo\Parties\Domain\PartyKind;
use Apollo\Parties\Domain\PartyProfile;
use Illuminate\Support\Facades\DB;

// Invoices over real reservations. Required by integration.php, whose ledger, actors and helpers it shares.

$invoices = $app->make(Invoices::class);
$places = ['Aeropuerto Factura' => 'airport', 'Hotel Factura' => 'lodging'];
$origin = $destination = null;
foreach ([OPERATOR, OTHER_OPERATOR] as $operator) {
    foreach ($places as $name => $type) {
        DB::table('apollo_catalog_places')->insert(['operator_id' => $operator, 'id' => $id = $uuid(), 'name' => $name, 'type' => $type, 'aliases' => '[]', 'active' => true, 'revision' => 1]);
        if ($operator === OPERATOR) {
            $type === 'airport' ? $origin = $id : $destination = $id;
        }
    }
}
$agency = static function (string $name, string $operator = OPERATOR) use ($app, $user, $uuid): string {
    $partner = $app->make(PartnerDirectory::class)->create(PartyKind::Agency, null, new PartnerDetails($name, null, null, null), $user);
    $app->make(PartyStore::class)->save($operator, new PartyProfile(PartyKind::Agency, $id = $uuid(), $partner->id, null, true, 1, 'optional', []));

    return $id;
};
$sequence = 0;
/** Reservation with one service. @return array{reservation: string, service: string} */
$reserve = function (array $header, array $service, string $operator = OPERATOR) use (&$sequence, $uuid, $origin, $destination): array {
    $reservation = $uuid();
    $type = isset($service['excursion_name']) ? 'excursion' : 'transfer';
    $date = $service['date'];
    $price = isset($service['amount']) ? [
        'rate_status'  => 'authorized', 'rate_id' => $uuid(), 'rate_revision' => 1, 'rate_amount' => min(max((float) $service['amount'], 1), 9_999_999), 'rate_currency' => $service['currency'],
        'total_amount' => $service['amount'], 'total_status' => 'calculated',
    ] : ['rate_status' => 'pending', 'total_status' => 'rate_pending'];
    DB::table('apollo_reservations')->insert(['operator_id' => $operator, 'id' => $reservation, 'code' => sprintf('R-%06d', ++$sequence + 700000), 'type' => $type,
        'holder_name'                                       => 'Titular Factura', 'phone' => '8095550199', 'email' => 'privado@example.invalid', 'internal_notes' => 'NOTA-INTERNA', 'adults' => 2, 'children' => 1, 'infants' => 0,
        'source'                                            => isset($header['agency_id']) ? 'agency' : 'office', 'revision' => 1, ...$header]);
    if ($type === 'excursion') {
        DB::table('apollo_reservation_excursions')->insert(['operator_id' => $operator, 'reservation_id' => $reservation, 'excursion_id' => $uuid(),
            'excursion_name'                                              => $service['excursion_name'], 'service_date' => $date, 'shift_id' => $uuid(), 'shift_name' => 'Mañana', 'shift_time' => '08:00',
            'supplier_id'                                                 => $uuid(), 'pickup_time_overridden' => false, 'pickup_location_overridden' => false, ...$price,
            ...($price['rate_status'] === 'authorized' ? ['rate_charge_unit' => 'person', 'rate_lines' => '[{"quantity": 3}]'] : [])]);

        return ['reservation' => $reservation, 'service' => $reservation];
    }
    DB::table('apollo_reservation_routes')->insert(['operator_id' => $operator, 'id' => $route = $uuid(), 'reservation_id' => $reservation, 'position' => 1,
        'origin_id'                                               => $origin, 'destination_id' => $destination, 'kind' => 'arrival', 'mode' => 'private', 'scheduled_at' => $date.'T14:00:00-04:00', 'business_date' => $date, ...$price,
        ...($price['rate_status'] === 'authorized' ? ['zone_id' => $uuid(), 'rate_charge_unit' => 'service', 'rate_vehicle' => 'SUV', 'rate_max_passengers' => 6] : [])]);

    return ['reservation' => $reservation, 'service' => $route];
};
$touch = static fn (string $id, array $change): int => DB::table('apollo_reservations')->where('id', $id)->update([...$change, 'revision' => DB::raw('revision + 1')]);
$issueDate = BusinessDate::on('2031-01-15');
$byHand = static fn (array $ids): InvoiceRequest => InvoiceRequest::ofServices($issueDate, $ids);
$fortnightOf = static fn (string $agencyId, string $currency, array $noShows = [], ?string $branchId = null, string $start = '2031-01-01'): InvoiceRequest => InvoiceRequest::ofFortnight($issueDate, $agencyId, $currency, new Fortnight($start), $branchId, $noShows);
$issue = static fn (InvoiceRequest $request, ?string $id = null): array => $invoices->issue($id ?? $uuid(), $request, $invoices->preview($request)['fingerprint'] ?? str_repeat('0', 64));
$reasons = static fn (array $services): array => array_column($services, 'reason', 'service_id');

// The fortnight of an agency: both edges in, the 16th out, and nothing left out in silence.
$horizon = $agency('Agencia Horizonte');
$header = ['agency_id' => $horizon, 'agency_reference' => 'AG-77', 'branch_id' => 'branch-a'];
$first = $reserve($header, ['date' => '2031-01-01', 'currency' => 'USD', 'amount' => '65.00']);
$last = $reserve($header, ['date' => '2031-01-15', 'currency' => 'USD', 'amount' => '34.99', 'excursion_name' => 'Isla Sintética']);
$sixteenth = $reserve($header, ['date' => '2031-01-16', 'currency' => 'USD', 'amount' => '10.00']);
$pesos = $reserve($header, ['date' => '2031-01-10', 'currency' => 'DOP', 'amount' => '1500.00']);
$euros = $reserve($header, ['date' => '2031-01-10', 'currency' => 'EUR', 'amount' => '20.00']);
$unpriced = $reserve($header, ['date' => '2031-01-10']);
$free = $reserve($header, ['date' => '2031-01-10', 'currency' => 'USD', 'amount' => '0.00']);
$huge = $reserve($header, ['date' => '2031-01-10', 'currency' => 'USD', 'amount' => '10000000000.00', 'excursion_name' => 'Fuera de rango']);
$suspended = $reserve([...$header, 'status' => 'suspended'], ['date' => '2031-01-10', 'currency' => 'USD', 'amount' => '5.00']);
$cancelled = $reserve([...$header, 'status' => 'cancelled', 'status_reason' => 'Motivo'], ['date' => '2031-01-10', 'currency' => 'USD', 'amount' => '5.00']);
$noShow = $reserve($header, ['date' => '2031-01-12', 'currency' => 'USD', 'amount' => '40.00']);
DB::table('apollo_operations_services')->insert(['operator_id' => OPERATOR, 'id' => $noShow['service'], 'route_id' => $noShow['service'], 'reservation_id' => $noShow['reservation'], 'branch_id' => 'branch-a', 'service_type' => 'transfer']);
DB::table('apollo_operations_missions')->insert(['operator_id' => OPERATOR, 'id' => $noShow['service'], 'branch_id' => 'branch-a', 'planning_status' => 'unassigned', 'execution_status' => 'pending', 'revision' => 1, 'service_type' => 'transfer']);
DB::table('apollo_operations_mission_services')->insert(['operator_id' => OPERATOR, 'mission_id' => $noShow['service'], 'service_id' => $noShow['service'], 'position' => 1]);
DB::table('apollo_operations_missions')->where('id', $noShow['service'])->update(['planning_status' => 'assigned', 'assignment_kind' => 'own', 'driver_name' => 'Chofer Sintético', 'vehicle_label' => 'SUV 1', 'execution_status' => 'no_show', 'no_show_evidence' => json_encode(['synthetic' => true]), 'revision' => 2]);
$january1 = new Fortnight('2031-01-01');
$pending = $invoices->pending($january1, ['agency_id' => $horizon], 1);
check($reasons($pending['data']) == [
    $first['service']    => null, $last['service'] => null, $pesos['service'] => null, $noShow['service'] => null, $euros['service'] => 'currency_unsupported',
    $unpriced['service'] => 'price_pending', $free['service'] => 'no_charge', $huge['service'] => 'amount_out_of_range', $suspended['service'] => 'suspended', $cancelled['service'] => 'cancelled',
], 'Every service of the fortnight, with its reason: '.json_encode($reasons($pending['data'])));
$shown = array_column($pending['data'], null, 'service_id');
check($shown[$noShow['service']]['no_show'] === true && $shown[$first['service']]['no_show'] === false, 'The no-show is marked');
check($shown[$first['service']]['description'] === 'Traslado: Aeropuerto Factura → Hotel Factura' && $shown[$first['service']]['quantity'] === 1
    && $shown[$last['service']]['description'] === 'Excursión: Isla Sintética (Mañana)' && $shown[$last['service']]['quantity'] === 3, 'Readable services');
check(preg_match('/supplier|cost|NOTA-INTERNA|8095550199|privado@/i', json_encode($pending, JSON_THROW_ON_ERROR)) === 0, 'Neither supplier, cost, contact nor internal notes');
check(array_keys($reasons($invoices->pending($january1, ['agency_id' => $horizon, 'currency' => 'DOP'], 1)['data'])) == array_values(array_intersect(array_keys($shown), [$pesos['service'], $unpriced['service']])), 'By currency, keeping the ones without price');

// Preview: what enters, what stays out and what prevents the issue.
$request = $fortnightOf($horizon, 'USD');
$preview = $invoices->preview($request);
check(array_column($preview['lines'], 'service_id') === [$first['service'], $last['service']] && $preview['total_amount'] === '99.99' && $preview['rate'] === '58.98765432'
    && $preview['total_pesos'] === '5898.18' && $preview['obstacles'] === [] && $preview['notice'] === 'Documento interno sin valor fiscal.', 'Preview: '.json_encode($preview));
check($reasons($preview['excluded'])[$noShow['service']] === 'no_show' && $reasons($preview['excluded'])[$pesos['service']] === 'other_currency' && count($preview['excluded']) === 8, 'What stays out');
check($invoices->preview(InvoiceRequest::ofFortnight(BusinessDate::on('2031-01-14'), $horizon, 'USD', $january1, null, []))['obstacles'] === ['rate_missing'], 'Dollars need the rate of the day');
check($invoices->preview(InvoiceRequest::ofServices(BusinessDate::on('2031-06-01'), [$pesos['service']]))['obstacles'] === ['period_not_open'], 'The month must be open');
check($invoices->preview($byHand([$pesos['service'], $free['service']]))['obstacles'] === ['service_not_billable'], 'A chosen service is not dropped in silence');
fails(fn () => $invoices->preview($byHand([$first['service'], $pesos['service']])), InvalidArgumentException::class);
fails(fn () => $invoices->preview($byHand([$first['service'], $uuid()])), FinanceNotFound::class);
fails(fn () => $invoices->preview($fortnightOf($horizon, 'USD', [$sixteenth['service']])), FinanceNotFound::class);

// What the person saw is what is issued.
$state = $ledgerState();
$touch($last['reservation'], ['holder_name' => 'Otro Titular']);
fails(fn () => $invoices->issue($uuid(), $request, $preview['fingerprint']), FinanceConflict::class);
fails(fn () => $invoices->issue($uuid(), $fortnightOf($horizon, 'USD', [$noShow['service']]), $preview['fingerprint']), FinanceConflict::class);
check($ledgerState() === $state && DB::table('apollo_finance_invoices')->doesntExist(), 'A stale preview issues nothing');
$touch($last['reservation'], ['holder_name' => 'Titular Factura']);
$invoiceId = $uuid();
$issued = $invoices->issue($invoiceId, $request, $preview['fingerprint']);
check($issued['total_amount'] === '99.99' && $issued['customer'] == ['type' => 'agency', 'agency_id' => $horizon, 'reservation_id' => null, 'name' => 'Agencia Horizonte']
    && $issued['branch_id'] === 'branch-a' && $issued['fortnight_start'] === '2031-01-01' && $issued['rate'] === '58.98765432', 'Issued: '.json_encode($issued));
check($invoices->issue($invoiceId, $request, $preview['fingerprint']) == $issued && DB::table('apollo_finance_invoices')->count() === 1, 'A retry issues nothing');
fails(fn () => $invoices->issue($invoiceId, $byHand([$pesos['service']]), $preview['fingerprint']), FinanceConflict::class);
fails(fn () => $invoices->issue($invoiceId, $request, str_repeat('0', 64)), FinanceConflict::class);
$entry = $entries->find($issued['entry_id']);
check($entry['number'] === $issued['number'] && array_column($entry['lines'], 'amount') === ['99.99', '-99.99'] && $entry['lines'][0]['account']['role'] === 'receivable'
    && $entry['lines'][0]['debit'] === '5898.18' && $entry['branch_id'] === 'branch-a', 'One entry per invoice');
$detail = $invoices->find($invoiceId);
check($detail['issued_by_name'] === 'Synthetic finance actor' && $detail['lines'][0]['agency_reference'] === 'AG-77' && $detail['lines'][0]['holder_name'] === 'Titular Factura'
    && $detail['lines'][0]['tax_treatment'] === 'exempt', 'The invoice copies its data');

// Once only, whatever the way in.
check(! array_key_exists($first['service'], $reasons($invoices->pending($january1, ['agency_id' => $horizon], 1)['data'])), 'No longer pending');
check($reasons($invoices->preview($byHand([$first['service']]))['excluded']) === [$first['service'] => 'invoiced'], 'Already invoiced');
$frozen(fn () => DB::table('apollo_finance_invoices')->update(['customer_name' => 'Otro']));
$frozen(fn () => DB::table('apollo_finance_invoices')->delete());
$frozen(fn () => DB::table('apollo_finance_invoice_lines')->update(['total_amount' => 1]));
$frozen(fn () => DB::table('apollo_finance_invoice_lines')->delete());
$copy = (array) DB::table('apollo_finance_invoice_lines')->where('invoice_id', $invoiceId)->where('position', 1)->first();
$frozen(fn () => DB::table('apollo_finance_invoice_lines')->insert([...$copy, 'position' => 9, 'service_id' => $pesos['service']]));

// An invoice without lines never reaches the commit, not even with a valid entry.
$state = [$ledgerState(), DB::table('apollo_finance_invoices')->count()];
$refused = null;
try {
    DB::transaction(function () use ($post, $sale, $uuid, $invoiceId): void {
        $bare = $post->post($uuid(), $sale('2031-01-15', 'USD', '99.99', 'branch-a'));
        DB::table('apollo_finance_invoices')->insert([...(array) DB::table('apollo_finance_invoices')->where('id', $invoiceId)->first(), 'id' => $uuid(), 'entry_id' => $bare['id']]);
    });
} catch (PDOException $error) {
    $refused = $error->getCode().' '.$error->getMessage();
}
check(str_starts_with((string) $refused, '23514') && str_contains((string) $refused, 'An invoice needs its lines'), 'Invoice without lines: '.$refused);
check([$ledgerState(), DB::table('apollo_finance_invoices')->count()] === $state, 'Nor does its entry');

// The no-show enters when a person decides it. Pesos go in another invoice of the same fortnight.
$charged = $issue($fortnightOf($horizon, 'USD', [$noShow['service']]));
check($charged['total_amount'] === '40.00', 'The no-show was included by a person');
check($issue($fortnightOf($horizon, 'DOP'))['rate'] === null, 'Another currency, another invoice');
check($invoices->preview($request)['obstacles'] === ['nothing_to_invoice'], 'Nothing left');

// Direct sale: the holder, by reservation.
$direct = $reserve(['branch_id' => 'branch-b'], ['date' => '2031-01-20', 'currency' => 'DOP', 'amount' => '800.00']);
$otherDirect = $reserve(['branch_id' => 'branch-b'], ['date' => '2031-01-20', 'currency' => 'DOP', 'amount' => '900.00']);
fails(fn () => $invoices->preview($byHand([$direct['service'], $otherDirect['service']])), InvalidArgumentException::class);
$sold = $issue($byHand([$direct['service']]));
check($sold['customer'] == ['type' => 'holder', 'agency_id' => null, 'reservation_id' => $direct['reservation'], 'name' => 'Titular Factura'], 'Invoice to the holder');
check(array_keys($reasons($invoices->pending(new Fortnight('2031-01-16'), ['customer' => 'direct'], 1)['data'])) === [$otherDirect['service']], 'Direct sales apart');

// Later changes never touch the invoice; they show up next to what was invoiced.
check($invoices->exceptions(1)['data'] === [], 'No exceptions yet');
$touch($first['reservation'], ['internal_notes' => 'Otra nota']);
check($invoices->exceptions(1)['data'] === [], 'A change that does not affect the invoice is not an exception');
DB::table('apollo_reservation_routes')->where('id', $first['service'])->update(['total_amount' => '70.00']);
$touch($first['reservation'], []);
$touch($last['reservation'], ['status' => 'cancelled', 'status_reason' => 'Motivo']);
DB::table('apollo_reservation_routes')->where('id', $direct['service'])->update(['position' => null]);
$touch($direct['reservation'], []);
$exceptions = array_column($invoices->exceptions(1)['data'], null, 'service_id');
check(count($exceptions) === 3 && $exceptions[$first['service']]['differences'] === ['amount'] && $exceptions[$first['service']]['invoiced']['amount'] === '65.00'
    && $exceptions[$first['service']]['current']['amount'] === '70.00' && $exceptions[$last['service']]['differences'] === ['cancelled']
    && $exceptions[$direct['service']]['differences'] === ['removed'], 'Exceptions: '.json_encode($exceptions));
check($invoices->find($invoiceId) == $detail, 'The invoice is intact');

// Isolation and permissions.
$branchA = $member(OPERATOR, 'branch-a');
$branchB = $member(OPERATOR, 'branch-b');
fails(fn () => $as($branchB, fn () => $invoices->find($invoiceId)), FinanceNotFound::class);
fails(fn () => $as($branchB, fn () => $invoices->preview($byHand([$sixteenth['service']]))), FinanceNotFound::class);
fails(fn () => $as($branchB, fn () => $invoices->pending($january1, ['branch_id' => 'branch-a'], 1)), AccessDenied::class);
check(array_column($as($branchB, fn () => $invoices->list([], 1))['data'], 'id') === [$sold['id']] && count($as($branchB, fn () => $invoices->exceptions(1))['data']) === 1, 'A branch sees its own invoices');
check($as($branchB, fn () => $invoices->pending($january1, [], 1))['data'] === [], 'And its own services');
foreach ([fn () => $invoices->list([], 1), fn () => $invoices->exceptions(1), fn () => $invoices->pending($january1, [], 1)] as $read) {
    check($as($member(OTHER_OPERATOR), $read)['data'] === [], 'Another operator sees nothing');
    fails(fn () => $as($member(OPERATOR, null, ['reservations.view']), $read), AccessDenied::class);
}
fails(fn () => $as($member(OTHER_OPERATOR), fn () => $invoices->find($invoiceId)), FinanceNotFound::class);
fails(fn () => $as($member(OTHER_OPERATOR), fn () => $invoices->preview($byHand([$sixteenth['service']]))), FinanceNotFound::class);
foreach ([['finance.view'], ['finance.view', 'finance.treasury']] as $capabilities) {
    fails(fn () => $as($member(OPERATOR, null, $capabilities), fn () => $invoices->preview($request)), AccessDenied::class);
    fails(fn () => $as($member(OPERATOR, null, $capabilities), fn () => $invoices->issue($uuid(), $request, $preview['fingerprint'])), AccessDenied::class);
}

// A branch without a catalog is said in the preview instead of failing while issuing.
$unknown = $reserve(['agency_id' => $horizon, 'branch_id' => 'branch-z'], ['date' => '2031-03-02', 'currency' => 'DOP', 'amount' => '10.00']);
check($invoices->preview($byHand([$unknown['service']]))['obstacles'] === ['branch_not_provisioned'], 'Unknown branch');

// Services of two branches: one invoice for the agency, which no branch sees on its own.
$lagoon = $agency('Agencia Laguna');
$ofBranch = array_map(fn (string $branch): array => $reserve(['agency_id' => $lagoon, 'branch_id' => $branch], ['date' => '2031-01-05', 'currency' => 'DOP', 'amount' => '100.00']), ['branch-a', 'branch-b']);
check(count($invoices->preview($fortnightOf($lagoon, 'DOP', branchId: 'branch-a'))['lines']) === 1, 'One branch when asked');
$joint = $issue($fortnightOf($lagoon, 'DOP'));
check($joint['branch_id'] === null && $joint['total_amount'] === '200.00', 'One invoice for the whole agency');
fails(fn () => $as($branchA, fn () => $invoices->find($joint['id'])), FinanceNotFound::class);
check($as($branchA, fn () => $invoices->pending($january1, ['agency_id' => $lagoon], 1))['data'] === [], 'The branch no longer sees them pending');

// If the ledger or the invoice fails, nothing is left of the other.
$rolled = $reserve(['agency_id' => $lagoon], ['date' => '2031-01-06', 'currency' => 'DOP', 'amount' => '50.00']);
$state = [$ledgerState(), DB::table('apollo_finance_invoices')->count()];
fails(fn () => DB::transaction(function () use ($issue, $byHand, $rolled): void {
    $issue($byHand([$rolled['service']]));
    throw new DomainException;
}), DomainException::class);
check([$ledgerState(), DB::table('apollo_finance_invoices')->count()] === $state, 'Joint rollback of the invoice and AureusERP');

// Two processes: one service, two invoices.
$arguments = static fn (InvoiceRequest $request): array => ['services' => $request->serviceIds, 'fingerprint' => $invoices->preview($request)['fingerprint'], 'id' => $uuid()];
$chosen = $byHand([$rolled['service']]);
$rival = $arguments($chosen);
check($contend('issue', $rival, fn () => $issue($chosen), 'transactionid') === ['conflict' => true]
    && DB::table('apollo_finance_invoice_lines')->where('service_id', $rolled['service'])->count() === 1, 'A service is invoiced once');
// The same request twice.
$twice = $reserve(['agency_id' => $lagoon], ['date' => '2031-01-06', 'currency' => 'DOP', 'amount' => '51.00']);
$same = $arguments($byHand([$twice['service']]));
$answer = $contend('issue', $same, fn () => $invoices->issue($same['id'], $byHand([$twice['service']]), $same['fingerprint']), 'advisory');
check($answer == $invoices->issue($same['id'], $byHand([$twice['service']]), $same['fingerprint']), 'Two equal requests issue once');
// Invoice against cancellation, both ways.
$contested = $reserve(['agency_id' => $lagoon], ['date' => '2031-01-07', 'currency' => 'DOP', 'amount' => '52.00']);
check($contend('cancel', ['id' => $contested['reservation']], fn () => $issue($byHand([$contested['service']])), 'transactionid') === ['updated' => 1], 'The cancellation waits for the invoice');
check(in_array($contested['service'], array_column($invoices->exceptions(1)['data'], 'service_id'), true), 'And becomes an exception');
$lost = $reserve(['agency_id' => $lagoon], ['date' => '2031-01-07', 'currency' => 'DOP', 'amount' => '53.00']);
check($contend('issue', $arguments($byHand([$lost['service']])), fn () => $touch($lost['reservation'], ['status' => 'cancelled', 'status_reason' => 'Motivo']), 'transactionid') === ['conflict' => true]
    && $invoices->preview($byHand([$lost['service']]))['excluded'][0]['reason'] === 'cancelled', 'The invoice does not slip past a cancellation');
// Invoice against the closure of its month.
$closingMonth = $uuid();
$periods->open($closingMonth, new AccountingMonth('2031-02'));
$tail = $reserve(['agency_id' => $lagoon], ['date' => '2031-02-01', 'currency' => 'DOP', 'amount' => '54.00']);
$february = InvoiceRequest::ofServices(BusinessDate::on('2031-02-28'), [$tail['service']]);
check($contend('issue', [...$arguments($february), 'date' => '2031-02-28'], fn () => $periods->close($uuid(), $closingMonth, 1), 'transactionid') === ['conflict' => true]
    && $invoices->preview($february)['obstacles'] === ['period_not_open'], 'No invoice slips into a month being closed');

// A fortnight of 500 services is one invoice and one entry of two lines.
$volume = $agency('Agencia Volumen');
DB::transaction(function () use ($reserve, $volume): void {
    for ($n = 0; $n < 500; $n++) {
        $reserve(['agency_id' => $volume, 'branch_id' => 'branch-a'], ['date' => sprintf('2031-01-%02d', 1 + $n % 15), 'currency' => 'USD', 'amount' => sprintf('%d.%02d', 10 + $n, $n % 100)]
            + ($n % 5 === 0 ? ['excursion_name' => 'Isla Volumen'] : []));
    }
});
$started = hrtime(true);
DB::flushQueryLog();
DB::enableQueryLog();
$large = $issue($fortnightOf($volume, 'USD'));
$queries = count(DB::getQueryLog());
DB::disableQueryLog();
$elapsed = (int) ((hrtime(true) - $started) / 1e6);
check(count($invoices->find($large['id'])['lines']) === 500 && count($entries->find($large['entry_id'])['lines']) === 2, 'Every service in one invoice');
check($large['total_amount'] === DB::table('apollo_finance_invoice_lines')->where('invoice_id', $large['id'])->selectRaw('sum(total_amount)::text AS total')->value('total'), 'Exact total');
check($queries < 250 && $elapsed < 15000, "Preview and issue of 500 services: $queries queries, $elapsed ms");
echo "Invoice of 500 services: $queries queries, $elapsed ms\n";
