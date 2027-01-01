<?php

declare(strict_types=1);

use Apollo\Finance\Application\ApprovalStore;
use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\FinanceNotFound;
use Apollo\Finance\Application\SupplierApplications;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\ExchangeRate;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\AuthorizedActor;
use Illuminate\Support\Facades\DB;

$advances = $app->make(SupplierApplications::class);
$advanceSupplier = $supplierOf('Anticipos sintéticos');
$advanceFields = ['supplierId' => $advanceSupplier, 'date' => '2031-11-18', 'amount' => '1.00'];
$advancePayment = $payCarrier([], $advanceFields);
$advanceBill = $charge([$serve(['supplier' => $advanceSupplier])]);
$applyAdvance = static fn (array $p, array $i, string $amount, ?string $id = null): array => $as($payer,
    fn () => $advances->apply($id ?? $uuid(), $p['id'], $i['id'], $amount));
$withdraw = static fn (array $line, ?string $id = null): array => $as($payer, fn () => $advances->requestRelease($id ?? $uuid(), $line['id'], 1, 'Aplicación equivocada'));
$historyOf = static fn (array $p): array => $advances->list(['payment_id' => $p['id']], 1);
$reconcile = static function (array $p, array $i, string $due, string $left) use ($balRow, $payablesSummary, $historyOf, $advanceSupplier): void {
    $filter = ['supplier_id' => $advanceSupplier, 'currency' => $p['currency']];
    $summary = $payablesSummary->statement($filter, 1)['summary'];
    $aging = $payablesSummary->aging($filter, 1)['totals'][0]['total'] ?? '0.00';
    check([$balRow($i['id'])['balance'] ?? '0.00', $aging, $summary['payable'], $summary['unapplied'], $historyOf($p)['remaining_amount']] === [$due, $due, $due, $left, $left]
        && Cents::signed($summary['balance']) === Cents::parse($due) - Cents::parse($left), 'Debt, aging and statement agree: '.json_encode($summary));
};
fails(fn () => $applyAdvance($advancePayment, $advanceBill, '0.01'), FinanceConflict::class);
$confirmPayment($advancePayment);
$reconcile($advancePayment, $advanceBill, '100.00', '1.00');
$frozen(function () use ($advancePayment, $advanceBill, $payments, $uuid, $colleague): void {
    // A payment posting is not a settlement, even with a valid pair of source documents.
    DB::table('apollo_finance_supplier_applications')->insert([
        'operator_id' => OPERATOR, 'id' => $uuid(), 'payment_id' => $advancePayment['id'], 'invoice_id' => $advanceBill['id'],
        'amount'      => '0.01', 'application_date' => '2031-12-05', 'entry_id' => $payments->find($advancePayment['id'])['entry_id'],
        'approval_id' => null, 'actor_user_id' => $colleague, 'created_at' => gmdate('c'),
    ]);
});
$applyHere = static fn (): array => $advances->apply($uuid(), $advancePayment['id'], $advanceBill['id'], '0.01');
fails(fn () => $as($reviewer, $applyHere), AccessDenied::class);
foreach ([$member(OTHER_OPERATOR), $member(OPERATOR, 'branch-b')] as $outside) {
    fails(fn () => $as($outside, $applyHere), FinanceNotFound::class);
    fails(fn () => $as($outside, fn () => $historyOf($advancePayment)), FinanceNotFound::class);
}
$clock->day = '2032-04-20';
check($refusal(fn () => $applyAdvance($advancePayment, $advanceBill, '0.01')) === FinanceConflict::PERIOD_NOT_OPEN, 'Closed month of application');
$clock->day = '2031-12-05';
$stale = $payCarrier([$advanceBill['id'] => '0.01'], ['supplierId' => $advanceSupplier]);
$localPayer = new AuthorizedActor($colleague, $uuid(), OPERATOR, 'branch-a', ['finance.treasury']);
$localLine = $as($localPayer, $applyHere);
check($localLine['application_date'] === $clock->day && $localLine['origin'] === 'advance' && $localLine['applied_by_user_id'] === $colleague, 'Local payer and business date');
$reconcile($advancePayment, $advanceBill, '99.99', '0.99');
fails(fn () => $confirmPayment($stale), FinanceConflict::class);
$confirmPayment($stale, false);
$race = ['payment' => $advancePayment['id'], 'invoice' => $advanceBill['id'], 'payer' => $colleague, 'amount' => '0.99'];
$otherBill = $charge([$serve(['supplier' => $advanceSupplier, 'amount' => '0.99'])]);
$winnerId = $uuid();
$winner = static fn (): array => $applyAdvance($advancePayment, $advanceBill, '0.99', $winnerId);
check($contend('advance', ['invoice' => $otherBill['id']] + $race, $winner, 'advisory') === ['conflict' => true], 'One advance cannot pay two invoices twice');
$won = $winner();
fails(fn () => $applyAdvance($advancePayment, $advanceBill, '0.01', $winnerId), FinanceConflict::class);
$another = $payCarrier([], $advanceFields);
$confirmPayment($another);
$rejectedRelease = $withdraw($won);
$decide($reviewer, $rejectedRelease['id'], false);
check($historyOf($advancePayment)['data'][0]['release']['status'] === 'rejected'
    && $historyOf($advancePayment)['remaining_amount'] === '0.00', 'A rejected withdrawal releases nothing');
$askRelease = $withdraw($won);
check($withdraw($won, $askRelease['id']) == $askRelease, 'Retry release');
fails(fn () => $decide($second, $askRelease['id'], true), AccessDenied::class);
fails(fn () => $reversePayment($advancePayment), FinanceConflict::class);
fails(fn () => $annul($advanceBill['id']), FinanceConflict::class);
$frozen(function () use ($app, $reviewer, $askRelease): void {
    $app->make(ApprovalStore::class)->decide($reviewer, $askRelease['id'], 1, 'approved');
    DB::statement('SET CONSTRAINTS ALL IMMEDIATE');
});
$decide($reviewer, $askRelease['id'], true);
check($winner() == $won && $historyOf($advancePayment)['remaining_amount'] === '0.99', 'Retry preserves original response after withdrawal');
check($contend('advance', ['invoice' => $otherBill['id']] + $race, fn () => $applyAdvance($another, $otherBill, '0.99'), 'advisory') === ['conflict' => true], 'Two advances cannot overpay one invoice');
$voidOther = $annul($otherBill['id']);
check(count($payments->affected($voidOther['id'])) === 1, 'Void includes the later application');
$decide($second, $voidOther['id'], true);
$decide($reviewer, $reversePayment($another)['id'], true);
$reconcile($advancePayment, $advanceBill, '99.99', '0.99');
$undoAdvance = $reversePayment($advancePayment);
check(array_column($payments->affected($undoAdvance['id']), 'id') === [$localLine['id']], 'Only active applications are reversed');
fails(fn () => $applyAdvance($advancePayment, $advanceBill, '0.01'), FinanceConflict::class);
$decide($reviewer, $undoAdvance['id'], true);
$reconcile($advancePayment, $advanceBill, '100.00', '0.00');

$sharedAdvance = $payCarrier([], $advanceFields);
$confirmPayment($sharedAdvance);
$farBill = $charge([$serve(['supplier' => $advanceSupplier, 'branch' => 'branch-b'])]);
fails(fn () => $as($localPayer, fn () => $advances->apply($uuid(), $sharedAdvance['id'], $farBill['id'], '0.01')), FinanceNotFound::class);
$farLine = $applyAdvance($sharedAdvance, $farBill, '0.01');
$ownLine = $advances->apply($uuid(), $sharedAdvance['id'], $advanceBill['id'], '0.01');
check($ownLine['applied_by_user_id'] === $advanceBill['registered_by_user_id'], 'The registrar of the invoice may settle it with an advance');
$localReader = $member(OPERATOR, 'branch-a');
fails(fn () => $as($localReader, fn () => $historyOf($sharedAdvance)), FinanceNotFound::class);
fails(fn () => $as($localReader, fn () => $payments->find($sharedAdvance['id'])), FinanceNotFound::class);
fails(fn () => $as($localReader, fn () => $advances->requestRelease($uuid(), $farLine['id'], 1, 'Motivo')), FinanceNotFound::class);
$decide($reviewer, $reversePayment($sharedAdvance)['id'], true);

$beforeFx = $supplierBalance();
$advanceRate = $rates->propose($uuid(), BusinessDate::on('2031-11-18'), new ExchangeRate('60.50000000'));
$rates->approve($uuid(), $advanceRate['id'], 1);
$fxPayment = $payCarrier([], ['currency' => 'USD', 'amount' => '0.03'] + $advanceFields);
$confirmPayment($fxPayment);
$fxBill = $charge([$serve(['supplier' => $advanceSupplier, 'currency' => 'USD', 'amount' => '0.03'])]);
fails(fn () => $applyAdvance($fxPayment, $advanceBill, '0.01'), FinanceConflict::class);
$parts = [];
foreach (['0.02', '0.01', '0.00'] as $remaining) {
    $parts[] = $applyAdvance($fxPayment, $fxBill, '0.01');
    $reconcile($fxPayment, $fxBill, $remaining, $remaining);
}
check($supplierBalance() === $beforeFx, 'No residual pesos after three partial applications');
foreach ([1, 0, 2] as $index) {
    $decide($reviewer, $withdraw($parts[$index])['id'], true);
    $released = Cents::format(count(array_filter($historyOf($fxPayment)['data'], static fn (array $line): bool => $line['status'] === 'released')));
    $reconcile($fxPayment, $fxBill, $released, $released);
}
$decide($second, $annul($fxBill['id'])['id'], true);
$decide($reviewer, $reversePayment($fxPayment)['id'], true);
check($supplierBalance() === $beforeFx, 'All withdrawals and cancellations compensate in both currencies');
