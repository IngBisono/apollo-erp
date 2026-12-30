<?php

declare(strict_types=1);

use Apollo\Finance\Application\ApprovalStore;
use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\FinanceNotFound;
use Apollo\Finance\Application\Payables;
use Apollo\Finance\Application\SupplierPayments;
use Apollo\Finance\Application\SupplierPaymentStore;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Finance\Domain\ExchangeRate;
use Apollo\Finance\Domain\SupplierPaymentDraft;
use Apollo\Finance\Domain\TreasuryBox;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\AuthorizedActor;
use Illuminate\Support\Facades\DB;

// The person recording the payment did not register the invoices. The other person can decide operator-wide.
$payments = $app->make(SupplierPayments::class);
$payer = new AuthorizedActor($colleague, $uuid(), OPERATOR, null, ['finance.treasury', 'finance.view']);
$reviewer = $member(OPERATOR, null, ['approvals.manager', 'finance.view']);
$draftPayment = static function (array $split, array $change = []) use ($carrier): SupplierPaymentDraft {
    $fields = [...['supplierId' => $carrier, 'branchId' => 'branch-a', 'currency' => 'DOP', 'method' => 'transfer', 'amount' => '100.00', 'reference' => 'Banco 13'], ...$change];
    $fields['date'] = BusinessDate::on($change['date'] ?? '2031-11-25');
    $fields['allocations'] = array_map(static fn (string $id, string $amount): object => (object) ['invoice_id' => $id, 'amount' => $amount], array_keys($split), $split);

    return new SupplierPaymentDraft(...$fields);
};
$payCarrier = static fn (array $split = [], array $change = [], ?string $id = null): array => $as($payer, fn () => $payments->register($id ?? $uuid(), $draftPayment($split, $change)));
$confirmPayment = static fn (array $p, bool $approve = true): array => $decide($reviewer, $p['approval_id'], $approve);
$reversePayment = static fn (array $p): array => $as($payer, fn () => $payments->requestReversal($uuid(), $p['id'], 2, 'Pago equivocado'));
$active = static fn (array $p): array => DB::table('apollo_finance_supplier_active')->where('payment_id', $p['id'])->pluck('amount', 'invoice_id')->all();
$firstDebt = $charge([$serve()]);
$nextDebt = $charge([$serve()]);
$split = [$firstDebt['id'] => '100.00', $nextDebt['id'] => '0.01'];
$partial = [$nextDebt['id'] => '0.01'];
check($refusal(fn () => $payments->register($uuid(), $draftPayment($partial))) === FinanceConflict::OWN_INVOICE, 'Cannot pay a bill registered by the same person');
foreach (['finance.view', 'finance.payable', 'operations.costs', 'approvals.manager'] as $capability) {
    fails(fn () => $as($member(OPERATOR, null, [$capability]), fn () => $payments->register($uuid(), $draftPayment([]))), AccessDenied::class);
}
foreach ([['supplierId' => $guide], ['currency' => 'USD'], ['date' => '2031-11-19']] as $change) {
    fails(fn () => $payCarrier($partial, $change), FinanceConflict::class);
}
fails(fn () => $payCarrier([], ['date' => '2031-12-06']), InvalidArgumentException::class);
fails(fn () => $payCarrier([$uuid() => '1.00']), FinanceNotFound::class);
$beforePayments = $supplierBalance();
$beforeCount = DB::table('apollo_finance_entries')->count();
$proposed = $payCarrier($split, ['amount' => '120.00']);
$paymentId = $proposed['id'];
check($proposed['status'] === 'pending' && $proposed['entry_id'] === null && $active($proposed) === [] && DB::table('apollo_finance_entries')->count() === $beforeCount, 'Proposal posts nothing');
check($payCarrier(array_reverse($split), ['amount' => '120.00'], $paymentId) == $proposed, 'Reordered allocations retry the same payment');
fails(fn () => $payCarrier($partial, ['amount' => '120.00'], $paymentId), FinanceConflict::class);
fails(fn () => $payments->register($paymentId, $draftPayment($split, ['amount' => '120.00'])), FinanceConflict::class);
foreach ([$payer->membershipId, $uuid()] as $membership) {
    fails(fn () => $decide(new AuthorizedActor($colleague, $membership, OPERATOR, null, $all), $proposed['approval_id'], true), AccessDenied::class);
}
foreach ([$member(OTHER_OPERATOR), $branchB] as $outsider) {
    fails(fn () => $as($outsider, fn () => $payments->find($paymentId)), FinanceNotFound::class);
    fails(fn () => $as($outsider, fn () => $payments->requestReversal($uuid(), $paymentId, 2, 'Motivo')), FinanceNotFound::class);
    check($as($outsider, fn () => $payments->list([], 1))['data'] === [], 'Hidden payment');
}
fails(fn () => $as($member(OPERATOR, null, ['finance.treasury']), fn () => $payments->find($paymentId)), AccessDenied::class);
check($byA(fn () => $payments->find($paymentId))['approval']['status'] === 'pending', 'Pending for this branch');
// The ledger also protects a transaction written without the command handlers.
foreach (['payments', 'allocations', 'payment_postings', 'payment_reversals', 'applications', 'release_requests', 'releases'] as $suffix) {
    $frozen(fn () => DB::table('apollo_finance_supplier_'.$suffix)->delete());
    $frozen(fn () => DB::table('apollo_finance_supplier_'.$suffix)->update(['operator_id' => OTHER_OPERATOR]));
}
$decisions = $app->make(ApprovalStore::class);
$paymentStore = $app->make(SupplierPaymentStore::class);
$unchanged = $ledgerState();
$frozen(function () use ($decisions, $reviewer, $proposed): void {
    $decisions->decide($reviewer, $proposed['approval_id'], 1, 'approved');
    DB::statement('SET CONSTRAINTS ALL IMMEDIATE');
});
$frozen(function () use ($post, $uuid): void {
    $post->post($uuid(), new EntryDraft('bank_dop', BusinessDate::on('2031-11-25'), 'DOP', 'Sin aprobar', [
        EntryLine::debit('supplier_advances', '1.00', 'Anticipo'), EntryLine::credit('bank_dop', '1.00', 'Banco'),
    ], 'branch-a'));
    DB::statement('SET CONSTRAINTS ALL IMMEDIATE');
});
$frozen(function () use ($decisions, $paymentStore, $reviewer, $proposed, $firstDebt): void {
    $decisions->decide($reviewer, $proposed['approval_id'], 1, 'approved');
    $paymentStore->post(OPERATOR, $proposed['id'], ['entry_id' => $firstDebt['entry_id'], 'approval_id' => $proposed['approval_id'],
        'posted_by_user_id'                                    => $reviewer->userId, 'posted_at' => gmdate('c')]);
});
$frozen(function () use ($paymentId, $joint): void {
    DB::table('apollo_finance_supplier_allocations')->insert(['operator_id' => OPERATOR, 'payment_id' => $paymentId,
        'invoice_id'                                                        => $joint['id'], 'amount' => '1.00', 'settled_before' => '0.00']);
    DB::statement('SET CONSTRAINTS ALL IMMEDIATE');
});
check($ledgerState() === $unchanged && $payments->find($paymentId)['status'] === 'pending', 'Invalid payment transactions leave the approval and ledger intact');

$decisionId = $uuid();
$confirmTwice = static fn (): array => $as($reviewer, fn () => $approvals->decide($decisionId, $proposed['approval_id'], 1, true));
check($confirmTwice() == $confirmTwice() && $active($proposed) == $split && DB::table('apollo_finance_entries')->count() === $beforeCount + 3, 'One payment and two applications');
$posted = $payments->find($paymentId);
check($posted['revision'] === 2 && $posted['status'] === 'posted' && $posted['approval']['decided_by_user_id'] === $user, 'Posted by another person');
$byInvoice = array_column($posted['allocations'], null, 'invoice_id');
check($byInvoice[$firstDebt['id']]['invoice_number'] === $firstDebt['number']
    && $byInvoice[$firstDebt['id']]['invoice_date'] === $firstDebt['invoice_date']
    && $byInvoice[$firstDebt['id']]['invoice_total_amount'] === $firstDebt['total_amount'], 'Allocation includes invoice metadata');
$accountsOf = static fn (string $entry): array => array_map(static fn (array $line): array => [$line['account']['role'], $line['debit'], $line['credit']], $entries->find($entry)['lines']);
check($accountsOf($posted['entry_id']) === [['supplier_advances', '120.00', '0.00'], ['bank_dop', '0.00', '120.00']], 'Advance against bank');
check($accountsOf(array_column($posted['allocations'], 'entry_id', 'invoice_id')[$firstDebt['id']]) === [['supplier_advances', '0.00', '100.00'], ['payable', '100.00', '0.00']], 'Advance applied against debt');
fails(fn () => $payCarrier([$firstDebt['id'] => '0.01']), FinanceConflict::class);
$frozen(function () use ($post, $uuid, $posted, $firstDebt): void {
    $post->settle($uuid(), new EntryDraft('general', BusinessDate::on('2031-11-25'), 'DOP', 'Sin aplicación', [
        EntryLine::credit('supplier_advances', '0.01', 'Anticipo'), EntryLine::debit('payable', '0.01', 'Factura'),
    ], 'branch-a'), $posted['entry_id'], 10001, $firstDebt['entry_id'], 10000, supplier: true);
    DB::statement('SET CONSTRAINTS ALL IMMEDIATE');
});
$frozen(function () use ($post, $uuid, $firstDebt): void {
    $post->reverse($uuid(), new EntryDraft('purchases', BusinessDate::on('2031-11-25'), 'DOP', 'Sin anulación', [
        EntryLine::debit('payable', '100.00', 'Factura'), EntryLine::credit('cost', '100.00', 'Costo'),
    ], 'branch-a'), $firstDebt['entry_id'], 0);
    DB::statement('SET CONSTRAINTS ALL IMMEDIATE');
});
$rollback = $reversePayment($posted);
$affectedRows = array_column($payments->affected($rollback['id']), null, 'invoice_id');
check(count($affectedRows) === 2 && $affectedRows[$firstDebt['id']]['invoice_number'] === $firstDebt['number']
    && $affectedRows[$firstDebt['id']]['invoice_date'] === '2031-11-20'
    && $affectedRows[$firstDebt['id']]['payment_date'] === '2031-11-25'
    && $affectedRows[$firstDebt['id']]['payment_amount'] === '120.00', 'Both applications shown with invoice and payment details before deciding');
fails(fn () => $byA(fn () => $payments->affected($rollback['id'])), AccessDenied::class);
fails(fn () => $annul($firstDebt['id']), FinanceConflict::class);
fails(fn () => $decide($second, $rollback['id'], true), AccessDenied::class);
$unchanged = $ledgerState();
$frozen(function () use ($decisions, $paymentStore, $reviewer, $rollback, $posted, $firstDebt): void {
    $decisions->decide($reviewer, $rollback['id'], 1, 'approved');
    $paymentStore->reverse(OPERATOR, $posted['id'], ['entry_id' => $firstDebt['entry_id'], 'approval_id' => $rollback['id'],
        'reversed_by_user_id'                                   => $reviewer->userId, 'reversed_at' => gmdate('c')]);
});
$frozen(function () use ($decisions, $paymentStore, $reviewer, $rollback, $payments, $posted): void {
    $decisions->decide($reviewer, $rollback['id'], 1, 'approved');
    $line = $payments->affected($rollback['id'])[0];
    $paymentStore->release(OPERATOR, ['application_id' => $line['id'], 'entry_id' => $posted['entry_id'], 'approval_id' => $rollback['id'],
        'release_date'                                 => '2031-12-05', 'actor_user_id' => $reviewer->userId, 'created_at' => gmdate('c')]);
});
check($ledgerState() === $unchanged && $active($posted) == $split, 'A bad withdrawal or reversal rolls back the decision too');
$decide($reviewer, $rollback['id'], false);
check($active($posted) == $split && count($payments->affected($rollback['id'])) === 2, 'Rejecting the reversal keeps the applications and snapshot');
$decide($reviewer, $reversePayment($posted)['id'], true);
$reversed = $payments->find($paymentId);
check($reversed['status'] === 'reversed' && $active($posted) === [] && count(array_filter(array_column($reversed['allocations'], 'release_entry_id'))) === 2
    && $supplierBalance() == $beforePayments && $accountsOf($reversed['reversal']['entry_id']) === [['bank_dop', '120.00', '0.00'], ['supplier_advances', '0.00', '120.00']], 'Full reversal restores debts and bank');
check($payCarrier($split, ['amount' => '120.00'], $paymentId) == $proposed, 'The original receipt of the command survives its reversal');
fails(fn () => $reversePayment($posted), FinanceConflict::class);

// Two approvals race for the same bill. A changed balance is never silently turned into an advance.
$onePayment = $payCarrier($partial);
$anotherPayment = $payCarrier($partial);
check($contend('decide', ['id' => $anotherPayment['approval_id'], 'decider' => $user], fn () => $confirmPayment($onePayment), 'advisory') === ['conflict' => true], 'The slower proposal is stale');
check($active($onePayment) == $partial && $payments->find($anotherPayment['id'])['approval']['status'] === 'pending', 'One application, one undecided request');
$confirmPayment($anotherPayment, false);
check($payments->find($anotherPayment['id'])['status'] === 'rejected', 'Rejected payment');
$voidPaid = $annul($nextDebt['id']);
check(array_column($payments->affected($voidPaid['id']), 'amount') === ['0.01'], 'The void shows the withdrawal');
fails(fn () => $reversePayment($onePayment), FinanceConflict::class);
fails(fn () => $payCarrier($partial), FinanceConflict::class);
$decide($second, $voidPaid['id'], true);
check($payments->find($onePayment['id'])['status'] === 'posted' && $active($onePayment) === [] && $bills->find($nextDebt['id'])['status'] === 'voided', 'The void leaves the whole payment as an advance');
$decide($reviewer, $reversePayment($onePayment)['id'], true);

$branchPayer = new AuthorizedActor($colleague, $uuid(), OPERATOR, 'branch-a', ['finance.treasury']);
// The joint invoice from the previous case is still awaiting a void decision.
fails(fn () => $payCarrier([$joint['id'] => '10.00']), FinanceConflict::class);
$sharedDebt = $charge([$serve(), $serve(['branch' => 'branch-b'])]);
$jointSplit = [$sharedDebt['id'] => '10.00'];
fails(fn () => $as($branchPayer, fn () => $payments->register($uuid(), $draftPayment($jointSplit))), FinanceNotFound::class);
fails(fn () => $as($branchPayer, fn () => $payments->register($uuid(), $draftPayment([], ['branchId' => 'branch-b']))), AccessDenied::class);
$sharedPayment = $payCarrier($jointSplit);
fails(fn () => $byA(fn () => $payments->find($sharedPayment['id'])), FinanceNotFound::class);
check(! in_array($sharedPayment['approval_id'], array_column($byA(fn () => $approvals->list(['status' => 'pending'], 1))['data'], 'id'), true), 'The approval respects joint scope');
$confirmPayment($sharedPayment);
check($active($sharedPayment) == $jointSplit, 'Operator-wide payment of a joint invoice');

// Independent cumulative rounding on the advance and on the debt. Withdraw the first payment before the last one.
$usdDebt = $charge([$serve(['currency' => 'USD', 'amount' => '1.01'])]);
$usdPayment = ['currency' => 'USD', 'amount' => '0.51'];
check($refusal(fn () => $payCarrier([], $usdPayment)) === FinanceConflict::RATE_MISSING, 'Missing daily rate');
$paymentRate = $rates->propose($uuid(), BusinessDate::on('2031-11-25'), new ExchangeRate('60.50000000'));
$rates->approve($uuid(), $paymentRate['id'], 1);
$usdBefore = $supplierBalance();
$half = $payCarrier([$usdDebt['id'] => '0.51'], $usdPayment);
$confirmPayment($half);
$usdPosted = $payments->find($half['id']);
$conversion = $accountsOf($usdPosted['allocations'][0]['entry_id']);
check($usdPosted['rate'] === '60.50000000' && $conversion === [['supplier_advances', '0.00', '30.86'], ['payable', '30.08', '0.00'], ['exchange_difference', '0.78', '0.00']], 'Two rates: '.json_encode($conversion));
$rest = $payCarrier([$usdDebt['id'] => '0.50'], $usdPayment);
$confirmPayment($rest);
$decide($reviewer, $reversePayment($half)['id'], true);
$decide($reviewer, $reversePayment($rest)['id'], true);
check($supplierBalance() == $usdBefore, 'Both currencies return to the original cent');

// The cash count is blind. A pending proposal neither consumes cash nor bypasses the closing.
$clock->day = '2032-04-20';
$april = $open('2032-04');
$boxB = new TreasuryBox('branch-b', 'cash', 'DOP');
$cashFields = ['branchId' => 'branch-b', 'date' => '2032-04-05', 'amount' => '1.00', 'method' => 'cash', 'reference' => null];
$pendingCash = $payCarrier([], $cashFields);
check($payments->pendingCash($boxB, BusinessDate::on('2032-04-05')) && ! $payments->pendingCash($boxB, BusinessDate::on('2032-04-04')), 'Blind warning for the right day');
$lost = $contend('decide', ['id' => $pendingCash['approval_id'], 'decider' => $user, 'today' => $clock->day], fn () => $count('2032-04-05', '0.00'), 'advisory');
check($lost === ['conflict' => true] && $refusal(fn () => $confirmPayment($pendingCash)) === FinanceConflict::CASH_DAY_CLOSED, 'The count won the lock');
check($payments->find($pendingCash['id'])['status'] === 'pending' && $refusal(fn () => $payCarrier([], $cashFields)) === FinanceConflict::CASH_DAY_CLOSED, 'No backdating into a closed day');
$confirmPayment($pendingCash, false);
check(! $payments->pendingCash($boxB, BusinessDate::on('2032-04-05')), 'The warning is gone');
$cashFields['date'] = '2032-04-06';
$cashIn('500.00', $cashFields['date']);
$tooMuch = $payCarrier([], ['amount' => '9999999.00'] + $cashFields);
$stable = $ledgerState();
check($refusal(fn () => $confirmPayment($tooMuch)) === FinanceConflict::CASH_INSUFFICIENT && $ledgerState() === $stable, 'No overdraft or partial entry');
$confirmPayment($tooMuch, false);
$onHand = $payCarrier([], $cashFields);
$confirmPayment($onHand);
check($accountsOf($payments->find($onHand['id'])['entry_id'])[1] === ['cash_dop', '0.00', '1.00'], 'A cash payment reduces this box');

// A closed statement keeps its picture, even if the payment was made earlier.
$sheetApril = $openSheet('2032-04-10', '0.00');
$marked = $revise($sheetApril, mark: $bankIds($sheetApril['id'], 'in_transit'));
$closedApril = $close($revise($marked, ['statement_balance' => $marked['marked_amount']]));
$latePayment = $payCarrier([], ['branchId' => 'branch-b', 'date' => '2032-04-09']);
$confirmPayment($latePayment);
$afterApril = $openSheet('2032-04-18', '0.00');
check($figures($sheets->find($closedApril['id'])) === $figures($closedApril)
    && in_array($payments->find($latePayment['id'])['entry_id'], $bankIds($afterApril['id'], 'in_transit'), true), 'A late payment is in the next statement');
$monthEnd = $payCarrier([], ['date' => '2032-04-12']);
$lost = $contend('decide', ['id' => $monthEnd['approval_id'], 'decider' => $user, 'today' => $clock->day], fn () => $periods->close($uuid(), $april['id'], 1), 'transactionid');
check($lost === ['conflict' => true] && $refusal(fn () => $confirmPayment($monthEnd)) === FinanceConflict::PERIOD_NOT_OPEN
    && $payments->find($monthEnd['id'])['status'] === 'pending', 'The closed month keeps the payment pending');
$clock->day = '2031-12-05';

// Supplier invoice balances: unpaid, partial, settled, pending decision, rejected, reversed, voided, currencies, branches and ledger reconciliation.
$payablesSummary = $app->make(Payables::class);
$balRow = static fn (string $invoiceId): ?array => ($rows = $payablesSummary->invoices(['invoice_id' => $invoiceId], 1)['data']) === [] ? null : $rows[0];
$bOne = $charge([$serve(['supplier' => $guide, 'branch' => 'branch-a', 'currency' => 'USD', 'amount' => '10.05'])], ['number' => null, 'reason' => 'Sin documento']);
$decide($second, $bOne['approval_id'], true);
$nextRate = $rates->propose($uuid(), BusinessDate::on('2031-11-21'), new ExchangeRate('59'));
$rates->approve($uuid(), $nextRate['id'], 1);
$bTwo = $charge([$serve(['supplier' => $guide, 'branch' => 'branch-b', 'currency' => 'USD', 'amount' => '20.10'])], ['date' => '2031-11-21']);
$bPendingInv = $charge([$serve(['supplier' => $guide, 'branch' => 'branch-a', 'currency' => 'USD', 'amount' => '30.00'])], ['amounts' => ['31.00'], 'reason' => 'Pendiente']);
$bRejInv = $charge([$serve(['supplier' => $guide, 'branch' => 'branch-a', 'currency' => 'USD', 'amount' => '40.00'])], ['amounts' => ['41.00'], 'reason' => 'Rechazada']);
$decide($second, $bRejInv['approval_id'], false);
$bVoidInv = $charge([$serve(['supplier' => $guide, 'branch' => 'branch-a', 'currency' => 'USD', 'amount' => '50.00'])]);
$bVoidPay = $payCarrier([$bVoidInv['id'] => '50.00'], ['supplierId' => $guide, 'currency' => 'USD', 'amount' => '50.00']);
$confirmPayment($bVoidPay);
$decide($second, $annul($bVoidInv['id'])['id'], true);
check($balRow($bPendingInv['id']) === null && $balRow($bRejInv['id']) === null && $balRow($bVoidInv['id']) === null, 'Pending, rejected and voided invoices are excluded from balances');
$pPart = $payCarrier([$bOne['id'] => '4.03', $bTwo['id'] => '20.10'], ['supplierId' => $guide, 'currency' => 'USD', 'amount' => '24.13']);
$pPending = $payCarrier([$bOne['id'] => '6.02'], ['supplierId' => $guide, 'currency' => 'USD', 'amount' => '6.02']);
$pRej = $payCarrier([$bOne['id'] => '1.00'], ['supplierId' => $guide, 'currency' => 'USD', 'amount' => '1.00']);
$confirmPayment($pRej, false);
$rBefore = $balRow($bOne['id']);
check($rBefore['number'] === null && str_starts_with($rBefore['entry_number'], 'COM/2031/') && $rBefore['paid_amount'] === '0.00'
    && $rBefore['pending_amount'] === '10.05' && $rBefore['balance'] === '10.05' && $rBefore['status'] === 'open'
    && $rBefore['registered_by_user_id'] === $user, 'Pending payments do not reduce balance: '.json_encode($rBefore));
$confirmPayment($pPart);
$rAfter = $balRow($bOne['id']);
check($rAfter['paid_amount'] === '4.03' && $rAfter['pending_amount'] === '6.02' && $rAfter['balance'] === '6.02' && $rAfter['status'] === 'open', 'Partial payment: '.json_encode($rAfter));
$pPartByInv = array_column($payments->find($pPart['id'])['allocations'], null, 'invoice_id');
check($pPartByInv[$bOne['id']]['invoice_number'] === null && $pPartByInv[$bOne['id']]['invoice_total_amount'] === '10.05', 'Allocation preserves null invoice_number without document');
check($balRow($bTwo['id'])['balance'] === '0.00' && $balRow($bTwo['id'])['status'] === 'settled', 'Settled invoice');
// The second proposal was made before the first payment: it must be recorded again.
fails(fn () => $confirmPayment($pPending), FinanceConflict::class);
$confirmPayment($pPending, false);
$pPending = $payCarrier([$bOne['id'] => '6.02'], ['supplierId' => $guide, 'currency' => 'USD', 'amount' => '6.02']);
$confirmPayment($pPending);
check($balRow($bOne['id'])['balance'] === '0.00' && $balRow($bOne['id'])['pending_amount'] === '0.00' && $balRow($bOne['id'])['status'] === 'settled', 'Fully paid');
$decide($reviewer, $reversePayment($pPending)['id'], true);
check($balRow($bOne['id'])['balance'] === '6.02' && $balRow($bOne['id'])['status'] === 'open', 'Reversed payment restores open balance');
check(array_column($payablesSummary->invoices(['supplier_id' => $guide, 'currency' => 'USD', 'status' => 'open', 'from' => '2031-11-20', 'to' => '2031-11-20'], 1)['data'], 'invoice_id') === [$bOne['id']], 'Balance filters');
check(array_diff(array_column($as($branchA, fn () => $payablesSummary->invoices([], 1))['data'], 'branch_id'), ['branch-a']) === [], 'Branch sees only its own invoices');
check($as($branchA, fn () => $payablesSummary->invoices(['invoice_id' => $sharedDebt['id']], 1))['data'] === [], 'Branch does not see joint invoice');
check($as($member(OTHER_OPERATOR), fn () => $payablesSummary->invoices([], 1))['data'] === [], 'Other operator sees nothing');
fails(fn () => $as($member(OPERATOR, null, ['reservations.view']), fn () => $payablesSummary->invoices([], 1)), AccessDenied::class);
foreach (['DOP', 'USD'] as $curr) {
    $allBalances = [];
    for ($p = 1; $p <= 20; $p++) {
        $chunk = $payablesSummary->invoices(['currency' => $curr], $p);
        array_push($allBalances, ...$chunk['data']);
        if (! $chunk['has_more']) {
            break;
        }
    }
    $sumCents = array_sum(array_map(Cents::parse(...), array_column($allBalances, 'balance')));
    $ledgerCents = Cents::signed((string) DB::selectOne(<<<'SQL'
        SELECT coalesce(-sum(m.amount_currency), 0)::numeric(20,2)::text AS owed
        FROM apollo_finance_entries e
        JOIN accounts_account_move_lines m ON m.move_id = e.move_id
        JOIN apollo_finance_accounts a ON a.operator_id = e.operator_id AND a.account_id = m.account_id AND a.role = 'payable'
        WHERE e.operator_id = ? AND e.currency = ?
        SQL, [OPERATOR, $curr])->owed);
    check($sumCents === $ledgerCents, "Supplier invoice balances match payable ledger in {$curr}: {$sumCents} === {$ledgerCents}");
}

// Payables aging by invoice date at both edges of every bucket.
$agedPayable = static function (string $day) use ($clock, $payablesSummary, $guide): array {
    $clock->day = $day;
    $result = $payablesSummary->aging(['supplier_id' => $guide, 'currency' => 'USD'], 1);
    $clock->day = '2031-12-05';
    check($result['as_of'] === $day && count($result['data']) === 1 && $result['data'][0]['total'] === '6.02'
        && $result['totals'][0]['total'] === '6.02', 'Payables aging: '.json_encode($result));

    return array_keys(array_filter(array_diff_key($result['data'][0], ['supplier' => 1, 'currency' => 1, 'total' => 1]),
        static fn (string $amount): bool => $amount === '6.02'));
};
foreach (['2031-11-20' => 'days_0_30', '2031-12-20' => 'days_0_30', '2031-12-21' => 'days_31_60', '2032-01-19' => 'days_31_60',
    '2032-01-20'       => 'days_61_90', '2032-02-18' => 'days_61_90', '2032-02-19' => 'days_over_90'] as $day => $bucket) {
    check($agedPayable($day) === [$bucket], $day.' is '.$bucket.': '.json_encode($agedPayable($day)));
}
$allAging = $payablesSummary->aging([], 1);
check(array_column($allAging['totals'], 'currency') === ['DOP', 'USD'], 'Payables aging totals by currency');
foreach ($allAging['totals'] as $currencyTotal) {
    $ledgerCents = Cents::signed((string) DB::selectOne(<<<'SQL'
        SELECT coalesce(-sum(m.amount_currency), 0)::numeric(20,2)::text AS owed
        FROM apollo_finance_entries e
        JOIN accounts_account_move_lines m ON m.move_id = e.move_id
        JOIN apollo_finance_accounts a ON a.operator_id = e.operator_id AND a.account_id = m.account_id AND a.role = 'payable'
        WHERE e.operator_id = ? AND e.currency = ?
        SQL, [OPERATOR, $currencyTotal['currency']])->owed);
    check(Cents::parse($currencyTotal['total']) === $ledgerCents, 'Aging total matches payable ledger in '.$currencyTotal['currency']);
}
check(array_column($as($branchB, fn () => $payablesSummary->aging([], 1))['data'], 'currency') === [], 'Branch B sees no open payables here');
check($as($member(OTHER_OPERATOR), fn () => $payablesSummary->aging([], 1))['data'] === [], 'Other operator aging is empty');
fails(fn () => $as($member(OPERATOR, null, ['reservations.view']), fn () => $payablesSummary->aging([], 1)), AccessDenied::class);

// Supplier statement: invoices, voids, payments, reversals, and separate payable vs unapplied advance.
// It includes the trip of 101.01 that supplier-invoices.php registers and voids.
$stmt = $payablesSummary->statement(['supplier_id' => $guide, 'currency' => 'USD'], 1);
check($stmt['supplier'] === ['id' => $guide, 'name' => 'Excursiones Sintéticas'] && $stmt['currency'] === 'USD'
    && $stmt['summary'] === ['invoiced' => '181.16', 'voided' => '151.01', 'paid' => '74.13', 'balance' => '-43.98', 'payable' => '6.02', 'unapplied' => '50.00'],
    'Supplier statement separates open debt and remaining advance: '.json_encode($stmt['summary']));
$running = [];
for ($p = 1; $p <= 10; $p++) {
    $chunk = $payablesSummary->statement(['supplier_id' => $guide, 'currency' => 'USD'], $p);
    array_push($running, ...$chunk['data']);
    if (! $chunk['has_more']) {
        break;
    }
}
$acc = 0;
foreach (array_reverse($running) as $movement) {
    $acc += Cents::signed($movement['amount']);
    check(Cents::signed($movement['balance']) === $acc, 'Supplier running balance: '.json_encode($movement));
}
check(array_diff(['invoice', 'invoice_void', 'payment', 'payment_reversal'], array_column($running, 'type')) === [], 'Every movement type in supplier statement');
$byMove = static fn (array $rows): array => array_reduce($rows, static fn (array $acc, array $row): array => [...$acc, $row['type'].':'.$row['id'] => $row], []);
$guideMoves = $byMove($running);
check($guideMoves['invoice:'.$bTwo['id']]['document'] === $bTwo['number']
    && $guideMoves['invoice:'.$bOne['id']]['document'] === null
    && $guideMoves['invoice_void:'.$bVoidInv['id']]['document'] === $bVoidInv['number']
    && $guideMoves['payment:'.$pPart['id']]['document'] === 'Banco 13'
    && $guideMoves['payment_reversal:'.$pPending['id']]['document'] === 'Banco 13', 'Statement movements carry document or null');
$carrierMoves = $byMove($payablesSummary->statement(['supplier_id' => $carrier, 'currency' => 'DOP'], 1)['data']);
check($carrierMoves['payment:'.$onHand['id']]['document'] === null, 'Cash payment carries null document in statement');
$filteredStmt = $payablesSummary->statement(['supplier_id' => $guide, 'currency' => 'USD', 'from' => '2031-12-01', 'to' => '2031-12-31'], 1);
check(! in_array('invoice', array_column($filteredStmt['data'], 'type'), true)
    && $filteredStmt['summary'] === $stmt['summary'], 'Date filter selects movements, not summary');
$pesos = $payablesSummary->statement(['supplier_id' => $guide, 'currency' => 'DOP'], 1);
check($pesos['summary']['paid'] === '0.00' && $pesos['summary']['unapplied'] === '0.00'
    && array_intersect(array_column($pesos['data'], 'id'), array_column($running, 'id')) === [], 'Currencies stay separated');
$branchAStmt = $as($branchA, fn () => $payablesSummary->statement(['supplier_id' => $guide, 'currency' => 'USD'], 1));
check(! in_array($bTwo['id'], array_column($branchAStmt['data'], 'id'), true)
    && ! in_array($pPart['id'], array_column($branchAStmt['data'], 'id'), true)
    && $branchAStmt['summary']['unapplied'] === '50.00', 'Branch statement excludes other branch invoices and cross-branch payments');
check($as($branchB, fn () => $payablesSummary->statement(['supplier_id' => $guide, 'currency' => 'USD'], 1))['summary']['paid'] === '0.00', 'Branch B sees none of branch A payments');
fails(fn () => $as($member(OTHER_OPERATOR), fn () => $payablesSummary->statement(['supplier_id' => $guide, 'currency' => 'USD'], 1)), FinanceNotFound::class);
fails(fn () => $payablesSummary->statement(['supplier_id' => $uuid(), 'currency' => 'USD'], 1), FinanceNotFound::class);
fails(fn () => $as($member(OPERATOR, null, ['sales.view']), fn () => $payablesSummary->statement(['supplier_id' => $guide, 'currency' => 'USD'], 1)), AccessDenied::class);
