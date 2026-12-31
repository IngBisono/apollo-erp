<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Identity\Contracts\AuthorizedActor;

/** The amount applied to a debt and the amount consumed from an advance have independent rounding histories. */
final readonly class SupplierSettlement
{
    public const ADVANCES = 'supplier_advances';

    public function __construct(private SupplierPaymentStore $store, private SupplierInvoiceStore $invoices, private PostEntry $ledger, private FinanceOperations $operations) {}

    /**
     * @param  ?BusinessDate  $date  Fixed for a payment proposal. An advance instead takes the later document date.
     * @return array{array, string} Invoice and amount already settled, under its lock.
     */
    public function check(string $operator, ?string $branch, int $payer, string $supplier, string $currency, ?BusinessDate $date, array $line): array
    {
        $invoice = $this->invoices->find($operator, $branch, $line['invoice_id']) ?? throw new FinanceNotFound;
        if ($invoice['supplier']['id'] !== $supplier || $invoice['currency'] !== $currency || ($date !== null && $invoice['invoice_date'] > $date->value)
            || $invoice['status'] !== 'registered' || ($invoice['void']['status'] ?? null) === 'pending') {
            throw new FinanceConflict('The invoice cannot be paid.');
        }
        // Provisional segregation rule, independent from the mandatory second person for every decision.
        if ($invoice['registered_by_user_id'] === $payer) {
            throw new FinanceConflict('The payer registered the invoice.', FinanceConflict::OWN_INVOICE);
        }
        $settled = $this->used($operator, $invoice['id'], null);
        if ($settled + Cents::parse($line['amount']) > Cents::parse($invoice['total_amount'])
            || (isset($line['settled_before']) && $line['settled_before'] !== Cents::format($settled))) {
            throw new FinanceConflict('The outstanding amount changed.');
        }

        return [$invoice, Cents::format($settled)];
    }

    /** A void and a reversal must never promise to release the same application. */
    public function holdForRelease(string $operator, ?string $invoiceId, ?string $paymentId): array
    {
        if ($invoiceId !== null) {
            $this->store->hold($operator, [$invoiceId], []);
        }
        $lines = $this->store->active($operator, $invoiceId, $paymentId);
        $this->store->hold($operator, $invoiceId === null ? array_column($lines, 'invoice_id') : [],
            $paymentId === null ? array_column($lines, 'payment_id') : [$paymentId]);
        if ($lines !== $this->store->active($operator, $invoiceId, $paymentId)
            || $this->store->pendingRelease($operator, array_column($lines, 'id'))) {
            throw new FinanceConflict('The applications changed.');
        }
        foreach ($lines as $line) {
            $other = $invoiceId === null ? $this->invoices->find($operator, null, $line['invoice_id'])['void']
                : $this->store->find($operator, null, $line['payment_id'])['reversal'];
            if (($other['status'] ?? null) === 'pending') {
                throw new FinanceConflict('Another decision already involves this application.');
            }
        }

        return $lines;
    }

    public function release(AuthorizedActor $actor, string $operationId, array $approval, BusinessDate $date): void
    {
        $operator = $actor->operatorId;
        $void = $approval['kind'] === SupplierInvoiceVoid::KIND;
        $lines = $this->holdForRelease($operator, $void ? $approval['subject_id'] : null, $void ? null : $approval['subject_id']);
        $keys = array_flip(['id', 'invoice_id', 'payment_id', 'amount', 'application_date', 'entry_id']);
        if ($lines !== array_map(static fn (array $row): array => array_intersect_key($row, $keys), $this->store->affected($operator, $approval['id']))) {
            throw new FinanceConflict('The release no longer matches the request.');
        }
        foreach ($lines as $line) {
            $invoice = $this->invoices->find($operator, null, $line['invoice_id']) ?? throw new FinanceConflict;
            $payment = $this->store->find($operator, null, $line['payment_id']) ?? throw new FinanceConflict;
            $this->move($actor, $operationId, $approval['id'], $payment, $invoice, $line['amount'], $date->orLater($line['application_date']), $line);
        }
    }

    public function move(AuthorizedActor $actor, string $operationId, ?string $approvalId, array $payment, array $invoice, string $amount, BusinessDate $date, ?array $release = null): void
    {
        $operator = $actor->operatorId;
        $id = $approvalId === null ? $operationId : $release['id'] ?? FinanceOperation::derived($operationId.'.'.$invoice['id'], 'supplier_application', 'applied', $payment['id'], 1, [])->operationId;
        $applies = $release === null;
        $offset = $applies ? 0 : Cents::parse($amount);
        $name = mb_substr($payment['supplier']['name'], 0, 200);
        $entry = $this->ledger->settle(FinanceOperation::derived($operationId.'.'.$id, 'entry', 'posted', $id, 1, [])->operationId,
            new EntryDraft(Settlement::JOURNAL, $date, $payment['currency'], ($applies ? 'Aplicación a ' : 'Retiro de ').$invoice['entry_number'],
                $applies ? [EntryLine::credit(self::ADVANCES, $amount, $name), EntryLine::debit('payable', $amount, $name)]
                    : [EntryLine::debit(self::ADVANCES, $amount, $name), EntryLine::credit('payable', $amount, $name)], $invoice['branch_id']),
            $payment['entry_id'], $this->used($operator, null, $payment['id']) - $offset,
            $invoice['entry_id'], $this->used($operator, $invoice['id'], null) - $offset, supplier: true);
        $row = ['entry_id' => $entry['id'], 'approval_id' => $approvalId, 'actor_user_id' => $actor->userId, 'created_at' => gmdate('c')];
        if ($applies) {
            $row += ['id' => $id, 'payment_id' => $payment['id'], 'invoice_id' => $invoice['id'], 'amount' => $amount, 'application_date' => $date->value];
            $this->store->apply($operator, $row);
        } else {
            $row += ['application_id' => $id, 'release_date' => $date->value];
            $this->store->release($operator, $row);
        }
        // Direct applications are the primary command, already recorded by FinanceOperations::run.
        if ($approvalId === null) {
            return;
        }
        $operation = FinanceOperation::derived($operationId.'.'.$id, 'supplier_application', $applies ? 'applied' : 'released', $id, 1, ['approval_id' => $approvalId]);
        $this->operations->record($actor, $operation, [$release, [...$row, 'revision' => $applies ? 1 : 2]]);
    }

    public function used(string $operator, ?string $invoice, ?string $payment): int
    {
        return Cents::parse($this->store->appliedAmount($operator, $invoice, $payment));
    }
}
