<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\FinanceClock;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\AuthorizedActor;

/** Uses the money of a receipt to pay an invoice of the same customer and currency, wholly or in part. */
final readonly class Applications
{
    private const WRITE = ['finance.receivable'];

    public function __construct(
        private FinanceOperations $operations,
        private ApplicationStore $store,
        private ReceiptStore $receipts,
        private InvoiceStore $invoices,
        private CreditNoteStore $notes,
        private Settlement $settlement,
        private Approvals $approvals,
        private ActorNames $actors,
        private FinanceClock $clock,
    ) {}

    public function apply(string $operationId, string $receiptId, string $invoiceId, string $amount): array
    {
        $cents = Cents::parse($amount);
        $operation = FinanceOperation::create($operationId, ApplicationRelease::ENTITY, 'applied', ['receipt_id' => $receiptId, 'invoice_id' => $invoiceId, 'amount' => $amount]);

        return $this->operations->run($operation, self::WRITE, function (AuthorizedActor $actor) use ($operationId, $receiptId, $invoiceId, $amount, $cents): array {
            $operator = $actor->operatorId;
            $invoice = $this->invoices->find($operator, $actor->branchId, $invoiceId) ?? throw new FinanceNotFound;
            if ($this->receipts->find($operator, $actor->branchId, $receiptId) === null) {
                throw new FinanceNotFound;
            }
            // Always the invoice first: a credit note and a reversal follow the same order.
            $this->notes->hold($operator, $invoiceId);
            $this->receipts->hold($operator, $receiptId);
            $receipt = $this->receipts->find($operator, null, $receiptId) ?? throw new FinanceNotFound;
            // Whoever decides a reversal approves what they read.
            if ($receipt['reversal'] !== null) {
                throw new FinanceConflict('The receipt is reversed or waits for a decision.');
            }
            if ($receipt['currency'] !== $invoice['currency'] || [$receipt['customer']['agency_id'], $receipt['customer']['reservation_id']] !== [$invoice['customer']['agency_id'], $invoice['customer']['reservation_id']]) {
                throw new FinanceConflict('A receipt pays invoices of its customer in its currency.');
            }
            if ($cents === 0 || $cents > Cents::parse($receipt['unapplied_amount']) || $cents > Cents::parse($invoice['total_amount']) - $this->settlement->settled($operator, $invoiceId)) {
                throw new FinanceConflict('There is not that much left to apply.');
            }
            $date = $this->clock->today()->orLater($receipt['receipt_date'])->orLater($invoice['invoice_date']);
            $entry = $this->settlement->post($operator, FinanceOperation::derived($operationId, 'entry', 'posted', $operationId, 1, [])->operationId, $receipt, $invoice, $cents, $date, applies: true);
            $this->store->apply($operator, ['id' => $operationId, 'receipt_id' => $receiptId, 'invoice_id' => $invoiceId, 'entry_id' => $entry['id'], 'amount' => $amount,
                'application_date'               => $date->value, 'applied_by_user_id' => $actor->userId, 'applied_at' => gmdate('c')]);

            return [null, $this->store->find($operator, null, $operationId) ?? throw new FinanceConflict];
        }, operatorWide: false);
    }

    /** Only asks for it: another person decides. */
    public function requestRelease(string $operationId, string $id, int $expectedRevision, string $reason): array
    {
        $actor = $this->operations->reader(self::WRITE);
        if ($this->store->find($actor->operatorId, $actor->branchId, $id) === null) {
            throw new FinanceNotFound;
        }

        return $this->approvals->request($operationId, ApplicationRelease::KIND, $id, $expectedRevision, $reason, self::WRITE, operatorWide: false);
    }

    public function list(array $filters, int $page): array
    {
        $actor = $this->operations->reader();
        $result = $this->store->list($actor->operatorId, $actor->branchId, $filters, $page);
        $names = $this->actors->lookup(array_values(array_unique(array_column($result['data'], 'applied_by_user_id'))));
        $result['data'] = array_map(static fn (array $row): array => [...$row, 'applied_by_name' => $names[$row['applied_by_user_id']] ?? null], $result['data']);

        return $result;
    }
}
