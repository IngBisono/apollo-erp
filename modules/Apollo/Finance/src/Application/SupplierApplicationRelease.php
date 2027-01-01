<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\FinanceClock;
use Apollo\Identity\Contracts\AuthorizedActor;

final readonly class SupplierApplicationRelease implements ApprovedAction
{
    public const KIND = 'supplier_application_release';

    public function __construct(private SupplierPaymentStore $store, private SupplierInvoiceStore $invoices,
        private SupplierSettlement $settlement, private FinanceClock $clock) {}

    public function kind(): string
    {
        return self::KIND;
    }

    public function describe(string $operator, string $subjectId, int $subjectRevision): string
    {
        [$line, $payment, $invoice] = $this->current($operator, $subjectId, $subjectRevision);

        return mb_substr(sprintf('Retirar %s %s del pago %s · %s · %s', $payment['currency'], $line['amount'], $payment['entry_number'],
            SupplierDebt::title($invoice), $payment['supplier']['name']), 0, 200);
    }

    public function execute(AuthorizedActor $actor, string $operationId, array $approval): void
    {
        [$line, $payment, $invoice] = $this->current($actor->operatorId, $approval['subject_id'], $approval['subject_revision']);
        $this->settlement->move($actor, $operationId, $approval['id'], $payment, $invoice, $line['amount'],
            $this->clock->today()->orLater($line['application_date']), $line);
    }

    private function current(string $operator, string $id, int $revision): array
    {
        $line = $this->store->applications($operator, null, ['id' => $id], 1)['data'][0] ?? throw new FinanceNotFound;
        $this->store->hold($operator, [$line['invoice_id']], [$line['payment_id']]);
        $payment = $this->store->find($operator, null, $line['payment_id']) ?? throw new FinanceConflict;
        $invoice = $this->invoices->find($operator, null, $line['invoice_id']) ?? throw new FinanceConflict;
        $active = $this->store->active($operator, $invoice['id'], $payment['id']);
        if ($revision !== 1 || ! in_array($id, array_column($active, 'id'), true)
            || ($payment['reversal']['status'] ?? null) === 'pending' || ($invoice['void']['status'] ?? null) === 'pending') {
            throw new FinanceConflict('The application is no longer available for release.');
        }

        return [$line, $payment, $invoice];
    }
}
