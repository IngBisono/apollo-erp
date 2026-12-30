<?php

declare(strict_types=1);

use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\FinanceNotFound;
use Apollo\Finance\Application\PayableServices;
use Apollo\Finance\Application\SupplierInvoiceApproval;
use Apollo\Finance\Application\SupplierInvoices;
use Apollo\Finance\Application\SupplierInvoiceStore;
use Apollo\Finance\Application\SupplierInvoiceVoid;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\ExchangeRate;
use Apollo\Finance\Domain\ServicePeriod;
use Apollo\Finance\Domain\SupplierInvoiceRequest;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Parties\Application\PartnerDirectory;
use Apollo\Parties\Application\PartyStore;
use Apollo\Parties\Domain\PartnerDetails;
use Apollo\Parties\Domain\PartyKind;
use Apollo\Parties\Domain\PartyProfile;
use Illuminate\Support\Facades\DB;

// Supplier invoices over real missions and their committed costs. Required by integration.php.

$payables = $app->make(PayableServices::class);
$bills = $app->make(SupplierInvoices::class);
$supplierOf = static function (string $name, string $operator = OPERATOR) use ($app, $user, $uuid): string {
    $partner = $app->make(PartnerDirectory::class)->create(PartyKind::Supplier, null, new PartnerDetails($name, null, null, null), $user);
    $app->make(PartyStore::class)->save($operator, new PartyProfile(PartyKind::Supplier, $id = $uuid(), $partner->id, null, true, 1, null, ['excursion', 'transport']));

    return $id;
};
$carrier = $supplierOf('Transporte Sintético');
$guide = $supplierOf('Excursiones Sintéticas');
/** Another commitment of Operations over the same service, as its own store writes it. */
$commit = static function (string $service, int $revision, array $cost, string $operator = OPERATOR, ?string $connection = null) use ($uuid): void {
    $status = $cost['status'] ?? 'agreed';
    DB::connection($connection)->table('apollo_operations_service_costs')->insert(['operator_id' => $operator, 'service_id' => $service, 'revision' => $revision, 'mission_id' => $service, 'mission_revision' => 1,
        'status'                                                                                 => $status, 'supplier_id' => $cost['supplier'], 'service_date' => $cost['date'], 'basis' => '{}',
        'rate_id'                                                                                => in_array($status, ['agreed', 'rule_pending'], true) ? $uuid() : null, 'rate_revision' => in_array($status, ['agreed', 'rule_pending'], true) ? 1 : null,
        'currency'                                                                               => in_array($status, ['agreed', 'rule_pending'], true) ? $cost['currency'] : null, 'amount' => $status === 'agreed' ? $cost['amount'] : null,
        'lines'                                                                                  => '[]', 'candidates' => $status === 'ambiguous' ? '[{}, {}]' : '[]', 'committed_at' => gmdate('c')]);
};
/** A service of a supplier with its committed cost. @return array{service: string, supplier: string, date: string, currency: string, amount: string, no_show: bool, reservation: string} */
$serve = static function (array $change = [], string $operator = OPERATOR) use ($reserve, $commit, $uuid, $user, $carrier): array {
    $ride = [...['supplier' => $carrier, 'date' => '2031-11-05', 'currency' => 'DOP', 'amount' => '100.00', 'branch' => 'branch-a', 'execution' => 'completed', 'status' => 'agreed', 'excursion' => false], ...$change];
    $sold = $reserve(['branch_id' => $ride['branch']], ['date' => $ride['date'], 'currency' => 'USD', 'amount' => '999.99'] + ($ride['excursion'] ? ['excursion_name' => 'Isla Proveedor'] : []), $operator);
    $type = $ride['excursion'] ? 'excursion' : 'transfer';
    $of = ['operator_id' => $operator, 'branch_id' => $ride['branch'], 'service_type' => $type];
    DB::table('apollo_operations_services')->insert([...$of, 'id' => $id = $uuid(), 'route_id' => $ride['excursion'] ? null : $sold['service'], 'reservation_id' => $sold['reservation']]);
    DB::table('apollo_operations_missions')->insert([...$of, 'id' => $id, 'planning_status' => 'assigned', 'assignment_kind' => 'supplier', 'supplier_id' => $ride['supplier'], 'execution_status' => 'pending', 'revision' => 1]);
    DB::table('apollo_operations_mission_services')->insert(['operator_id' => $operator, 'mission_id' => $id, 'service_id' => $id, 'position' => 1]);
    DB::table('apollo_operations_mission_events')->insert(['operator_id' => $operator, 'operation_id' => $uuid(), 'mission_id' => $id, 'event_type' => 'mission_created', 'actor_user_id' => $user, 'actor_membership_id' => $uuid(),
        'fingerprint'                                                    => str_repeat('a', 64), 'changed_fields' => '[]', 'after' => '{"revision": 1}', 'occurred_at' => gmdate('c')]);
    $commit($id, 1, $ride, $operator);
    if ($ride['execution'] !== 'pending') {
        DB::table('apollo_operations_missions')->where('id', $id)->update(['execution_status' => $ride['execution'], 'revision' => 2] + ($ride['execution'] === 'no_show' ? ['no_show_evidence' => '{"synthetic": true}'] : []));
    }

    return ['service' => $id, 'no_show' => $ride['execution'] === 'no_show', 'reservation' => $sold['reservation'], ...array_diff_key($ride, ['execution' => true])];
};
$billed = 0;
/** What the person sends. `amounts` changes what the supplier charges; `number` null means without document. */
$asking = static function (array $rides, array $change = []) use (&$billed): SupplierInvoiceRequest {
    $amounts = $change['amounts'] ?? array_column($rides, 'amount');
    $lines = array_map(static fn (array $ride, string $amount): object => (object) ['service_id' => $ride['service'], 'amount' => $amount, 'cost_revision' => $ride['revision'] ?? 1, 'no_show' => $ride['no_show']], $rides, $amounts);

    return new SupplierInvoiceRequest($change['supplier'] ?? $rides[0]['supplier'], array_key_exists('number', $change) ? $change['number'] : sprintf('F-%05d', ++$billed), BusinessDate::on($change['date'] ?? '2031-11-20'),
        $change['currency'] ?? $rides[0]['currency'], $change['total'] ?? Cents::format(array_sum(array_map(Cents::parse(...), $amounts))), SupplierInvoiceRequest::lines($lines), $change['reason'] ?? null);
};
$charge = static fn (array $rides, array $change = [], ?string $id = null): array => $bills->register($id ?? $uuid(), $asking($rides, $change));
$annul = static fn (string $id, int $revision = 1): array => $bills->requestVoid($uuid(), $id, $revision, 'Factura equivocada');
$payablesState = static fn (): array => [$ledgerState(), ...array_map(static fn (string $table): int => DB::table('apollo_finance_supplier_invoice'.$table)->count(), ['s', '_lines', '_postings', '_voids']), DB::table('apollo_finance_approvals')->count()];
$refusal = static function (callable $work): string {
    try {
        $work();
    } catch (FinanceConflict $conflict) {
        return $conflict->errorCode;
    }

    return 'accepted';
};
$supplierBalance = static fn (): array => (array) DB::selectOne(<<<'SQL'
    SELECT round(coalesce(sum(m.debit - m.credit), 0), 2)::text AS pesos,
        round(coalesce(sum(m.amount_currency) FILTER (WHERE e.currency = 'USD'), 0), 2)::text AS dollars
        FROM apollo_finance_entries e
        JOIN accounts_account_move_lines m ON m.move_id = e.move_id JOIN apollo_finance_accounts a ON a.operator_id = e.operator_id AND a.account_id = m.account_id AND a.role = 'payable'
        WHERE e.operator_id = ?
    SQL, [OPERATOR]);
$open('2031-11');
$november = new ServicePeriod(BusinessDate::on('2031-11-01'), BusinessDate::on('2031-11-30'));
$waiting = static fn (array $filters = []): array => array_column($payables->pending($november, $filters, 1)['data'], null, 'service_id');

// What is left to settle: performed services with their agreed cost, no-shows apart and the ones without a cost with the reason.
$ride = $serve(['date' => '2031-11-01']);
$trip = $serve(['date' => '2031-11-30', 'supplier' => $guide, 'currency' => 'USD', 'amount' => '101.01', 'excursion' => true]);
$absent = $serve(['execution' => 'no_show', 'amount' => '60.00']);
$unpriced = $serve(['status' => 'none']);
$halfPriced = $serve(['status' => 'rule_pending']);
$doubtful = $serve(['status' => 'ambiguous']);
$outside = $serve(['date' => '2031-12-01']);
$future = $serve(['execution' => 'pending']);
$moving = $serve(['execution' => 'in_progress']);
$elsewhere = $serve(['branch' => 'branch-b']);
$unbilled = $waiting();
check(array_map(static fn (array $row): array => [$row['execution_status'], $row['committed_amount'], $row['reason']], $unbilled) == [
    $ride['service']       => ['completed', '100.00', null], $trip['service'] => ['completed', '101.01', null], $elsewhere['service'] => ['completed', '100.00', null],
    $unpriced['service']   => ['completed', null, 'cost_none'], $halfPriced['service'] => ['completed', null, 'cost_rule_pending'], $doubtful['service'] => ['completed', null, 'cost_ambiguous'],
], 'To settle: '.json_encode($unbilled));
check($unbilled[$ride['service']]['supplier'] === ['id' => $carrier, 'name' => 'Transporte Sintético'] && $unbilled[$ride['service']]['description'] === 'Traslado: Aeropuerto Factura → Hotel Factura'
    && preg_match('/^R-\d{6}$/', $unbilled[$ride['service']]['reservation_code']) === 1 && $unbilled[$trip['service']]['description'] === 'Excursión: Isla Proveedor (Mañana)' && $unbilled[$ride['service']]['cost_revision'] === 1, 'Readable: '.json_encode($unbilled[$trip['service']]));
check(array_keys($waiting(['supplier_id' => $guide])) === [$trip['service']] && array_keys($waiting(['execution_status' => 'no_show'])) === [$absent['service']]
    && array_keys($waiting(['branch_id' => 'branch-b'])) === [$elsewhere['service']] && count($waiting(['currency' => 'USD'])) === 4, 'Filters');
check(preg_match('/999\.99|Titular|NOTA-INTERNA|8095550199|privado@/', json_encode($unbilled, JSON_THROW_ON_ERROR)) === 0, 'Neither the sale price, the holder nor contacts');
fails(fn () => new ServicePeriod(BusinessDate::on('2031-11-02'), BusinessDate::on('2031-11-01')), InvalidArgumentException::class);

// What was agreed becomes a debt at once.
$before = $supplierBalance();
$id = $uuid();
$agreed = $charge([$ride], ['number' => ' ab 12 '], $id);
check([$agreed['status'], $agreed['revision'], $agreed['number'], $agreed['committed_amount'], $agreed['total_amount'], $agreed['difference_amount'], $agreed['needs_approval'], $agreed['approval_id'], $agreed['branch_id'], $agreed['service_count'], $agreed['tax_amount']]
    === ['registered', 1, 'ab 12', '100.00', '100.00', '0.00', false, null, 'branch-a', 1, '0.00'], 'Registered: '.json_encode($agreed));
$debt = $entries->find($agreed['entry_id']);
$after = $supplierBalance();
check(Cents::signed($after['pesos']) === Cents::signed($before['pesos']) - 10000 && $after['dollars'] === $before['dollars'], 'The agreed debt changes only the peso balance');
check($debt['journal'] === 'purchases' && str_starts_with($debt['number'], 'COM/2031/') && $debt['entry_date'] === '2031-11-20' && $debt['branch_id'] === 'branch-a'
    && array_map(static fn (array $line): array => [$line['account']['role'], $line['debit'], $line['credit'], $line['label']], $debt['lines']) === [['cost', '100.00', '0.00', 'Costo de servicios'], ['payable', '0.00', '100.00', 'Transporte Sintético']], 'Its entry: '.json_encode($debt));
$state = $payablesState();
check($bills->register($id, $asking([$ride], ['number' => ' ab 12 '])) == $agreed && $payablesState() === $state, 'A retry registers nothing else');
fails(fn () => $bills->register($id, $asking([$ride], ['number' => 'AB 13'])), FinanceConflict::class);
check(! isset($waiting()[$ride['service']]), 'Its service is settled');
$read = $bills->find($id);
check($read['registered_by_name'] === 'Synthetic finance actor' && $read['approval'] === null && $read['void'] === null && $read['obstacles'] === [] && $read['lines'][0]['tax_treatment'] === 'exempt' && $read['lines'][0]['changes'] === []
    && $read['lines'][0]['reservation_code'] === $unbilled[$ride['service']]['reservation_code'], 'Detail: '.json_encode($read));
check($refusal(fn () => $charge([$ride])) === 'service_invoiced', 'A service is in one invoice');
$spare = $serve();
foreach (['AB12', 'ab  1 2', "a\u{200B}b12", 'Ab 12'] as $same) {
    check($refusal(fn () => $charge([$spare], ['number' => $same])) === 'invoice_number_repeated', 'The same number: '.$same);
}
$ofGuide = $serve(['supplier' => $guide]);
check($charge([$ofGuide], ['number' => 'AB12'])['status'] === 'registered', 'Another supplier may use it');

// A dollar invoice takes the approved rate of its day.
check($refusal(fn () => $charge([$trip])) === 'rate_missing', 'Dollars need the rate of the day');
$rateOfDay = $rates->propose($uuid(), BusinessDate::on('2031-11-20'), new ExchangeRate('58.98765432'));
$rates->approve($uuid(), $rateOfDay['id'], 1);
$dollarBill = $charge([$trip]);
check($dollarBill['rate'] === '58.98765432' && $entries->find($dollarBill['entry_id'])['lines'][0]['debit'] === '5958.34', 'At its rate: '.json_encode($dollarBill));

// What is not what was agreed waits for a second person, and nothing is owed meanwhile.
$balanceBefore = $supplierBalance();
fails(fn () => $charge([$spare], ['amounts' => ['120.00']]), InvalidArgumentException::class);
fails(fn () => $charge([$spare], ['reason' => 'Sin diferencia']), InvalidArgumentException::class);
fails(fn () => $charge([$spare], ['number' => null]), InvalidArgumentException::class);
fails(fn () => $charge([$spare], ['total' => '99.00']), InvalidArgumentException::class);
fails(fn () => $charge([$spare], ['currency' => 'USD']), InvalidArgumentException::class);
fails(fn () => $charge([$spare], ['date' => '2031-12-06']), InvalidArgumentException::class);
$dearer = $charge([$spare, $absent], ['amounts' => ['120.00', '60.00'], 'number' => 'D-1', 'reason' => 'Subió el peaje']);
check([$dearer['status'], $dearer['revision'], $dearer['entry_id'], $dearer['committed_amount'], $dearer['total_amount'], $dearer['difference_amount']] === ['pending', 1, null, '160.00', '180.00', '20.00'] && $supplierBalance() == $balanceBefore, 'Pending: '.json_encode($dearer));
$read = $bills->find($dearer['id']);
check($read['approval']['status'] === 'pending' && $read['approval']['reason'] === 'Subió el peaje' && $read['approval']['requested_by_name'] === 'Synthetic finance actor' && $read['obstacles'] === []
    && array_column($read['lines'], 'base_amount', 'service_id') == [$spare['service'] => '120.00', $absent['service'] => '60.00'] && array_column($read['lines'], 'committed_amount', 'service_id') == [$spare['service'] => '100.00', $absent['service'] => '60.00'], 'Both amounts: '.json_encode($read));
$listed = array_column($approvals->list(['status' => 'pending'], 1)['data'], 'subject', 'id')[$dearer['approval_id']];
check($listed === 'Factura de proveedor D-1 · DOP 180.00, acordado 160.00 · con 1 no-show · Transporte Sintético', 'What the second person reads: '.$listed);
check($refusal(fn () => $charge([$spare])) === 'service_invoiced' && $refusal(fn () => $charge([$serve()], ['number' => 'd-1'])) === 'invoice_number_repeated', 'It keeps its services and its number while somebody decides');
foreach ([$member(OPERATOR, null, $all), $member(OPERATOR, null, $all, $uuid()), new AuthorizedActor($colleague, $uuid(), OPERATOR, null, WRITE), new AuthorizedActor($colleague, $uuid(), OPERATOR, 'branch-a', $all)] as $unfit) {
    fails(fn () => $decide($unfit, $dearer['approval_id'], true), AccessDenied::class);
}
fails(fn () => $annul($dearer['id']), FinanceConflict::class);
$decide($second, $dearer['approval_id'], true);
$accepted = $bills->find($dearer['id']);
check([$accepted['status'], $accepted['revision'], $accepted['approval']['decided_by_name'], $accepted['approval']['entry_id']] === ['registered', 2, 'Synthetic second person', $accepted['entry_id']] && $entries->find($accepted['entry_id'])['lines'][1]['credit'] === '180.00'
    && Cents::signed($supplierBalance()['pesos']) === Cents::signed($balanceBefore['pesos']) - 18000, 'Owed once it is approved: '.json_encode($accepted));
check(DB::table('apollo_finance_operations')->where('entity_id', $dearer['id'])->where('entity', 'supplier_invoice')->orderBy('occurred_at')->pluck('action')->sort()->values()->all() === ['approved', 'registered'], 'Both people in the log');
// A no-show for exactly what was agreed is also a difference, and it has to be said that it was one.
$gone = $serve(['execution' => 'no_show']);
check($refusal(fn () => $charge([[...$gone, 'no_show' => false]])) === 'service_changed' && $refusal(fn () => $charge([[...$serve(), 'no_show' => true]], ['reason' => 'Motivo'])) === 'service_changed', 'A no-show is never included by accident');
fails(fn () => $charge([$gone]), InvalidArgumentException::class);
$goneBill = $charge([$gone], ['reason' => 'El chofer fue']);
check($goneBill['status'] === 'pending' && $goneBill['difference_amount'] === '0.00', 'A no-show needs a second person');
// Without a document, always.
$paperless = $serve();
$verbal = $charge([$paperless], ['number' => null, 'reason' => 'Cobra sin factura']);
check($verbal['status'] === 'pending' && $verbal['number'] === null, 'Without a document');
$decide($second, $verbal['approval_id'], true);
check($entries->find($bills->find($verbal['id'])['entry_id'])['description'] === 'Cuenta de proveedor sin documento: Transporte Sintético', 'Its entry says so');
// A rejection frees the number and the services.
$decide($second, $goneBill['approval_id'], false);
check($bills->find($goneBill['id'])['status'] === 'rejected' && isset($waiting(['execution_status' => 'no_show'])[$gone['service']]) && $bills->list(['status' => 'rejected'], 1)['data'][0]['id'] === $goneBill['id'], 'Rejected');
$retaken = $charge([$gone], ['number' => $goneBill['number'], 'amounts' => ['0.50'], 'reason' => 'Cobra una parte']);
check($retaken['status'] === 'pending' && $retaken['difference_amount'] === '-99.50', 'Registered again with the same number');

// Voiding: a reverse entry, and the services and the number are free again.
$asked = $annul($agreed['id']);
check($asked['subject'] === 'Anular: Factura de proveedor ab 12 · DOP 100.00 · Transporte Sintético' && $bills->find($agreed['id'])['void']['status'] === 'pending', 'Asked: '.$asked['subject']);
fails(fn () => $annul($agreed['id']), FinanceConflict::class);
fails(fn () => $annul($agreed['id'], 2), FinanceConflict::class);
$pesosBefore = Cents::signed($supplierBalance()['pesos']);
$decide($second, $asked['id'], true);
$voided = $bills->find($agreed['id']);
check([$voided['status'], $voided['revision'], $voided['void']['entry_date']] === ['voided', 2, '2031-12-05'] && Cents::signed($supplierBalance()['pesos']) === $pesosBefore + 10000 && isset($waiting()[$ride['service']]), 'Voided: '.json_encode($voided));
check(DB::table('apollo_finance_entries')->where('id', $voided['void']['entry_id'])->value('reverses_entry_id') === $voided['entry_id'], 'It reverses its own entry');
fails(fn () => $annul($agreed['id'], 2), FinanceConflict::class);
check($charge([$ride], ['number' => 'AB-12'])['status'] === 'registered' && $charge([$serve()], ['number' => 'AB12'])['status'] === 'registered', 'Its service and its number can be used again');
$dollarsBefore = $supplierBalance();
$decide($second, $annul($dollarBill['id'])['id'], true);
check(Cents::signed($supplierBalance()['dollars']) === Cents::signed($dollarsBefore['dollars']) + 10101 && Cents::signed($supplierBalance()['pesos']) === Cents::signed($dollarsBefore['pesos']) + 595834, 'At the rate of the invoice');

// The cost was taken when it was registered: Operations is free to change it, and Finance sees the difference.
$firm = $serve(['amount' => '70.00']);
$firmBill = $charge([$firm]);
$found = static fn (): array => array_column($payables->exceptions($november, null, 1)['data'], null, 'service_id');
check(! isset($found()[$firm['service']]), 'Nothing changed yet');
$revised = $serve();
$charge([$revised], ['number' => str_repeat('ﬃ', 60)]);
$commit($revised['service'], 2, $revised);
check($found()[$revised['service']]['differences'] === ['cost'], 'Another cost revision even at the same amount');
$commit($firm['service'], 2, [...$firm, 'amount' => '75.00']);
$exception = $found()[$firm['service']];
check($exception['differences'] === ['cost'] && $exception['invoiced']['committed_amount'] === '70.00' && $exception['current']['committed_amount'] === '75.00' && $exception['supplier']['name'] === 'Transporte Sintético'
    && $bills->find($firmBill['id'])['committed_amount'] === '70.00' && $bills->find($firmBill['id'])['lines'][0]['changes'] === ['cost'], 'Changed cost: '.json_encode($exception));
$stale = $serve();
$commit($stale['service'], 2, [...$stale, 'amount' => '95.00']);
check($refusal(fn () => $charge([$stale])) === 'service_changed' && $charge([[...$stale, 'amount' => '95.00', 'revision' => 2]])['total_amount'] === '95.00', 'The cost of the list has to be the one of today');
DB::table('apollo_operations_missions')->where('id', $paperless['service'])->update(['supplier_id' => $guide, 'revision' => 3]);
DB::table('apollo_operations_missions')->where('id', $spare['service'])->update(['execution_status' => 'no_show', 'no_show_evidence' => '{"synthetic": true}', 'revision' => 3]);
check($found()[$paperless['service']]['differences'] === ['supplier'] && $found()[$spare['service']]['differences'] === ['execution_status'] && ! isset($waiting()[$paperless['service']]), 'Another supplier, another ending');
foreach ([$unpriced, $halfPriced, $doubtful, $future, $moving] as $unfit) {
    check($refusal(fn () => $charge([[...$unfit, 'amount' => '1.00']], ['reason' => 'Motivo'])) === 'service_changed', 'It cannot be included yet');
}
check($refusal(fn () => $charge([$serve()], ['supplier' => $guide])) === 'service_changed', 'Every service is of the supplier');

// Withdrawn after and before the invoice.
$withdraw = static fn (array $ride, ?string $connection = null): int => DB::connection($connection)->table('apollo_operations_missions')->where('id', $ride['service'])
    ->update(['execution_status' => 'pending', 'closed' => true, 'closed_cause' => 'reservation_cancelled', 'revision' => 3]);
$dropped = $serve();
$charge([$dropped]);
$withdraw($dropped);
check($found()[$dropped['service']]['differences'] === ['withdrawn'], 'Withdrawn after the invoice');
$early = $serve();
$withdraw($early);
check($refusal(fn () => $charge([$early])) === 'service_changed' && ! isset($waiting()[$early['service']]), 'Withdrawn before the invoice');
// At the same time: Operations never waits for Finance nor the other way around, and what it changed shows up.
config(['database.connections.rival' => config('database.connections.'.config('database.default'))]);
$rival = DB::connection('rival');
$crossed = [$serve(), $serve()];
$rival->statement("SET lock_timeout = '3s'");
$rival->beginTransaction();
$commit($crossed[0]['service'], 2, [...$crossed[0], 'amount' => '130.00'], connection: 'rival');
$withdraw($crossed[1], 'rival');
$crossedBill = DB::transaction(function () use ($charge, $crossed, $rival, $commit): array {
    DB::statement("SET LOCAL lock_timeout = '3s'");
    $registered = $charge($crossed);
    $commit($crossed[0]['service'], 3, [...$crossed[0], 'amount' => '140.00'], connection: 'rival');
    $rival->commit();

    return $registered;
});
check($crossedBill['committed_amount'] === '200.00' && $found()[$crossed[0]['service']]['current']['committed_amount'] === '140.00' && $found()[$crossed[1]['service']]['differences'] === ['withdrawn'], 'Crossed with Operations');
DB::purge('rival');

// Two processes at once: one service, one number, one request.
$sent = static fn (SupplierInvoiceRequest $request, ?string $id = null): array => ['id' => $id ?? $uuid(), 'supplier' => $request->supplierId, 'number' => $request->number, 'date' => $request->date->value, 'total' => $request->total,
    'lines'                                                                             => $request->lines];
$fought = $serve();
check($contend('bill', $sent($asking([$fought])), fn () => $charge([$fought]), 'transactionid') === ['conflict' => true] && DB::table('apollo_finance_supplier_invoice_lines')->where('service_id', $fought['service'])->count() === 1, 'A service is invoiced once');
[$one, $other] = [$serve(), $serve()];
check($contend('bill', $sent($asking([$one], ['number' => 'race 1'])), fn () => $charge([$other], ['number' => 'RACE1']), 'transactionid') === ['conflict' => true] && isset($waiting()[$one['service']]), 'A number is used once');
$twice = $uuid();
$request = $asking([$one]);
check($contend('bill', $sent($request, $twice), fn () => $bills->register($twice, $request), 'advisory') == $bills->register($twice, $request), 'Two equal requests register once');
$asked = $annul($twice);
check($contend('decide', ['id' => $asked['id'], 'decider' => $colleague], fn () => $decide($second, $asked['id'], true), 'transactionid') === ['conflict' => true] && $bills->find($twice)['status'] === 'voided', 'Voided once');

// Against the closure of its month, both ways, and an approval that arrives late.
$february = $open('2032-02');
$clock->day = '2032-02-20';
$inFebruary = $serve(['date' => '2032-02-01']);
check($contend('close', ['id' => $february['id'], 'revision' => 1], fn () => $charge([$inFebruary], ['date' => '2032-02-10']), 'transactionid')['status'] === 'closed', 'The closure waits for the invoice');
$march = $open('2032-03');
$clock->day = '2032-03-20';
[$late, $lost] = [$serve(['date' => '2032-03-01']), $serve(['date' => '2032-03-01'])];
$lateBill = $charge([$late], ['date' => '2032-03-10', 'amounts' => ['90.00'], 'reason' => 'Motivo']);
check($contend('bill', $sent($asking([$lost], ['date' => '2032-03-10'])) + ['today' => '2032-03-20'], fn () => $periods->close($uuid(), $march['id'], 1), 'transactionid') === ['conflict' => true]
    && $refusal(fn () => $charge([$lost], ['date' => '2032-03-10'])) === 'period_not_open', 'No invoice slips into a month being closed');
$state = $payablesState();
check($bills->find($lateBill['id'])['obstacles'] === ['period_not_open'] && $refusal(fn () => $decide($second, $lateBill['approval_id'], true)) === 'period_not_open' && $payablesState() === $state && $bills->find($lateBill['id'])['status'] === 'pending', 'The approval waits for an open month');
$clock->day = '2031-12-05';

// If the ledger or the invoice fails, nothing is left of the other.
$state = $payablesState();
fails(fn () => DB::transaction(function () use ($charge, $serve): void {
    $charge([$serve()]);
    throw new DomainException;
}), DomainException::class);
check(array_slice($payablesState(), 1) === array_slice($state, 1) && $payablesState()[0] === $state[0], 'Joint rollback');

// Branches, operators and permissions. Several branches need somebody of the whole operator.
$joint = $charge([$elsewhere, $lone = $serve()]);
check($joint['branch_id'] === null, 'One invoice for both branches');
$byA = static fn (callable $work): mixed => $as($branchA, $work);
fails(fn () => $byA(fn () => $charge([$serve(), $serve(['branch' => 'branch-b'])])), FinanceNotFound::class);
fails(fn () => $byA(fn () => $bills->find($joint['id'])), FinanceNotFound::class);
fails(fn () => $byA(fn () => $annul($joint['id'])), FinanceNotFound::class);
fails(fn () => $byA(fn () => $payables->pending($november, ['branch_id' => 'branch-b'], 1)), AccessDenied::class);
$ownBill = $byA(fn () => $charge([$serve()], ['number' => null, 'reason' => 'Motivo']));
check($ownBill['branch_id'] === 'branch-a' && ! in_array($joint['id'], array_column($byA(fn () => $bills->list([], 1))['data'], 'id'), true) && $as($branchB, fn () => $bills->list([], 1))['data'] === []
    && $as($branchB, fn () => $payables->exceptions($november, null, 1))['data'] === [], 'A branch sees its own');
$asked = $annul($joint['id']);
check(in_array(SupplierInvoiceApproval::KIND, $kinds($branchA), true) && ! in_array(SupplierInvoiceVoid::KIND, $kinds($branchB), true) && ! in_array(SupplierInvoiceApproval::KIND, $kinds($branchB), true), 'And only the approvals of its own');
$foreigner = $supplierOf('Proveedor Ajeno', OTHER_OPERATOR);
$foreign = $serve(['supplier' => $foreigner], OTHER_OPERATOR);
fails(fn () => $charge([$foreign], ['supplier' => $carrier]), FinanceNotFound::class);
fails(fn () => $charge([$serve()], ['supplier' => $foreigner]), FinanceNotFound::class);
foreach ([fn () => $bills->find($joint['id']), fn () => $annul($joint['id']), fn () => $charge([$lone])] as $hidden) {
    fails(fn () => $as($member(OTHER_OPERATOR), $hidden), FinanceNotFound::class);
}
check($as($member(OTHER_OPERATOR), fn () => $bills->list([], 1))['data'] === [] && array_column($as($member(OTHER_OPERATOR), fn () => $payables->pending($november, [], 1))['data'], 'service_id') === [$foreign['service']], 'Another operator sees only its own');
foreach ([['finance.view', 'finance.invoice', 'finance.receivable', 'finance.treasury', 'finance.refund'], ['operations.view', 'operations.costs'], ['approvals.manager']] as $capabilities) {
    fails(fn () => $as($member(OPERATOR, null, $capabilities), fn () => $charge([$lone])), AccessDenied::class);
    fails(fn () => $as($member(OPERATOR, null, $capabilities), fn () => $annul($joint['id'])), AccessDenied::class);
}
foreach (['operations.costs', 'reservations.view', 'sales.view', 'finance.payable'] as $capability) {
    foreach ([fn () => $payables->pending($november, [], 1), fn () => $payables->exceptions($november, null, 1), fn () => $bills->list([], 1), fn () => $bills->find($joint['id'])] as $reading) {
        fails(fn () => $as($member(OPERATOR, null, [$capability]), $reading), AccessDenied::class);
    }
}

// The database refuses what the module never writes.
foreach (['s', '_lines', '_postings', '_voids'] as $table) {
    $frozen(fn () => DB::table('apollo_finance_supplier_invoice'.$table)->delete());
}
$frozen(fn () => DB::table('apollo_finance_supplier_invoices')->update(['total_amount' => 1]));
$frozen(fn () => DB::table('apollo_finance_supplier_invoice_lines')->update(['committed_amount' => 1]));
$row = static fn (string $id): array => (array) DB::table('apollo_finance_supplier_invoices')->where('id', $id)->first();
$rowLine = (array) DB::table('apollo_finance_supplier_invoice_lines')->where('invoice_id', $ownBill['id'])->first();
$free = $serve();
$frozen(fn () => DB::table('apollo_finance_supplier_invoice_lines')->insert([...$rowLine, 'position' => 2, 'service_id' => $free['service'], 'committed_amount' => 0, 'base_amount' => 0, 'total_amount' => 0]));
$store = $app->make(SupplierInvoiceStore::class);
$posted = ['posted_by_user_id' => $colleague, 'posted_at' => gmdate('c')];
$loose = $post->post($uuid(), $sale('2031-11-20', 'DOP', '100.00', 'branch-a'));
$frozen(fn () => $store->post(OPERATOR, $ownBill['id'], [...$posted, 'entry_id' => $loose['id'], 'approval_id' => null]));
$frozen(fn () => $store->post(OPERATOR, $ownBill['id'], [...$posted, 'entry_id' => $loose['id'], 'approval_id' => $ownBill['approval_id']]));
$frozen(fn () => $store->void(OPERATOR, $joint['id'], ['approval_id' => $asked['id'], 'entry_id' => $loose['id'], 'void_date' => '2031-12-05', 'voided_by_user_id' => $colleague, 'voided_at' => gmdate('c')]));
// A difference that hides that it needs a second person, and an invoice that owes nothing and nobody decides.
foreach ([['base_amount' => '101.00', 'total_amount' => '101.00'], []] as $change) {
    $refused = null;
    try {
        DB::transaction(function () use ($row, $rowLine, $ownBill, $free, $uuid, $change): void {
            DB::table('apollo_finance_supplier_invoices')->insert([...$row($ownBill['id']), 'id' => $new = $uuid(), 'number' => 'X', 'number_key' => $new, 'needs_approval' => false, ...$change]);
            DB::table('apollo_finance_supplier_invoice_lines')->insert([...$rowLine, 'invoice_id' => $new, 'service_id' => $free['service'], ...$change]);
        });
    } catch (PDOException $error) {
        $refused = $error->getCode().' '.$error->getMessage();
    }
    check(str_starts_with((string) $refused, '23514') && str_contains((string) $refused, $change === [] ? 'or a request to a second person' : 'does not match its lines'), 'Refused: '.$refused);
}

// Posting to Aureus has a fixed cost. A thousand services must take no more queries than one.
$fleet = $supplierOf('Flota Volumen');
$rides = [];
DB::transaction(function () use ($serve, $fleet, &$rides): void {
    for ($n = 0; $n < SupplierInvoiceRequest::MAX_SERVICES; $n++) {
        $rides[] = $serve(['supplier' => $fleet, 'date' => sprintf('2031-11-%02d', 1 + $n % 28), 'amount' => sprintf('%d.%02d', 10 + $n, $n % 100)]);
    }
});
$measureInvoice = static function (array $services) use ($charge): array {
    DB::flushQueryLog();
    DB::enableQueryLog();
    $started = hrtime(true);
    try {
        $invoice = $charge($services);

        return [$invoice, count(DB::getQueryLog()), (int) ((hrtime(true) - $started) / 1e6)];
    } finally {
        DB::disableQueryLog();
    }
};
[$single, $singleQueries] = $measureInvoice([$serve(['supplier' => $fleet])]);
[$large, $queries, $elapsed] = $measureInvoice($rides);
check($single['status'] === 'registered' && $large['status'] === 'registered' && count($bills->find($large['id'])['lines']) === count($rides)
    && count($entries->find($large['entry_id'])['lines']) === 2, 'All services in one supplier invoice and one entry');
$measurement = "Supplier invoice of 1000 services: $queries queries ($singleQueries for one service), $elapsed ms";
check($queries <= $singleQueries && $queries < 250 && $elapsed < 15000, $measurement);
echo $measurement."\n";
