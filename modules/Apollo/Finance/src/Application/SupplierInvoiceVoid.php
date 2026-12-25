<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\FinanceClock;
use Apollo\Identity\Contracts\AuthorizedActor;

/** Compensates a registered supplier invoice when a second person approves it. Its services and its number are free again. */
final readonly class SupplierInvoiceVoid implements ApprovedAction
{
    public const KIND = 'supplier_invoice_void';

    public function __construct(private FinanceOperations $operations, private SupplierInvoiceStore $store, private SupplierDebt $debt, private FinanceClock $clock) {}

    public function kind(): string
    {
        return self::KIND;
    }

    public function describe(string $operator, string $subjectId, int $subjectRevision): string
    {
        $invoice = $this->debt->current($operator, $subjectId, $subjectRevision, 'registered');

        return sprintf('Anular: %s · %s %s · %s', SupplierDebt::title($invoice), $invoice['currency'], $invoice['total_amount'], mb_substr($invoice['supplier']['name'], 0, 60));
    }

    public function execute(AuthorizedActor $actor, string $operationId, array $approval): void
    {
        $id = $approval['subject_id'];
        $invoice = $this->debt->current($actor->operatorId, $id, $approval['subject_revision'], 'registered');
        // As in a credit note, the day of the approval in America/Santo_Domingo, never earlier than the invoice.
        $this->debt->void($actor, $operationId, $invoice, $approval['id'], $this->clock->today()->orLater($invoice['invoice_date']));
        $this->operations->record($actor, FinanceOperation::derived($operationId, SupplierDebt::ENTITY, 'voided', $id, $invoice['revision'], ['approval_id' => $approval['id']]),
            [$invoice, $this->store->find($actor->operatorId, null, $id) ?? throw new FinanceConflict]);
    }
}
