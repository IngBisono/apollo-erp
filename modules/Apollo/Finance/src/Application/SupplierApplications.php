<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\FinanceClock;
use Apollo\Finance\Domain\SupplierInvoiceRequest;
use Apollo\Identity\Contracts\AuthorizedActor;

final readonly class SupplierApplications
{
    private const WRITE = ['finance.treasury'];

    public function __construct(
        private FinanceOperations $operations,
        private SupplierPaymentStore $store,
        private SupplierInvoiceStore $invoices,
        private SupplierSettlement $settlement,
        private Approvals $approvals,
        private TreasuryRecords $records,
        private FinanceClock $clock,
    ) {}

    public function apply(string $operationId, string $paymentId, string $invoiceId, string $amount): array
    {
        $cents = Cents::parse($amount);
        $line = ['invoice_id' => $invoiceId, 'amount' => $amount];
        $operation = FinanceOperation::create($operationId, 'supplier_application', 'applied', ['payment_id' => $paymentId, ...$line]);

        return $this->operations->run($operation, self::WRITE, function (AuthorizedActor $actor) use ($operationId, $paymentId, $invoiceId, $line, $cents): array {
            $operator = $actor->operatorId;
            $this->store->hold($operator, [$invoiceId], [$paymentId]);
            $payment = $this->store->find($operator, $actor->branchId, $paymentId) ?? throw new FinanceNotFound;
            if ($payment['status'] !== 'posted' || ($payment['reversal']['status'] ?? null) === 'pending'
                || $cents === 0 || $cents > $this->available($operator, $payment)) {
                throw new FinanceConflict('The payment cannot cover this application.');
            }
            [$invoice] = $this->settlement->check($operator, $actor->branchId, $actor->userId, $payment['supplier']['id'], $payment['currency'], null, $line);
            $date = $this->clock->today()->orLater($payment['payment_date'])->orLater($invoice['invoice_date']);
            // Provisional policy: the outflow already had its second signature. Only withdrawal needs a new one.
            $this->settlement->move($actor, $operationId, null, $payment, $invoice, $line['amount'], $date);

            return [null, $this->store->applications($operator, $actor->branchId, ['id' => $operationId], 1)['data'][0] ?? throw new FinanceConflict];
        }, operatorWide: false);
    }

    public function requestRelease(string $operationId, string $id, int $expectedRevision, string $reason): array
    {
        $actor = $this->operations->reader(self::WRITE);
        if ($this->store->applications($actor->operatorId, $actor->branchId, ['id' => $id], 1)['data'] === []) {
            throw new FinanceNotFound;
        }

        return $this->approvals->request($operationId, SupplierApplicationRelease::KIND, $id, $expectedRevision,
            SupplierInvoiceRequest::reason($reason), self::WRITE, operatorWide: false);
    }

    public function list(array $filters, int $page): array
    {
        $actor = $this->records->reader();
        $operator = $actor->operatorId;
        if (isset($filters['payment_id'])) {
            $payment = $this->store->find($operator, $actor->branchId, $filters['payment_id']) ?? throw new FinanceNotFound;
            $remaining = $this->available($operator, $payment);
        } else {
            $invoice = $this->invoices->find($operator, $actor->branchId, $filters['invoice_id']) ?? throw new FinanceNotFound;
            $remaining = $invoice['status'] === 'registered' ? Cents::parse($invoice['total_amount']) - $this->settlement->used($operator, $invoice['id'], null) : 0;
        }
        $result = $this->store->applications($operator, $actor->branchId, $filters, $page);

        return [...$result, 'remaining_amount' => Cents::format($remaining), 'data' => $this->records->named($result['data'], 'applied_by', ['release'])];
    }

    private function available(string $operator, array $payment): int
    {
        return $payment['status'] === 'posted' ? Cents::parse($payment['amount']) - $this->settlement->used($operator, null, $payment['id']) : 0;
    }
}
