<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Identity\Contracts\AuthorizedActor;

/** Turns an invoice that is not what was agreed, or that has no document, into a debt when a second person accepts it. */
final readonly class SupplierInvoiceApproval implements ApprovedAction
{
    public const KIND = 'supplier_invoice';

    public function __construct(private FinanceOperations $operations, private SupplierInvoiceStore $store, private SupplierDebt $debt) {}

    public function kind(): string
    {
        return self::KIND;
    }

    public function describe(string $operator, string $subjectId, int $subjectRevision): string
    {
        $invoice = $this->debt->current($operator, $subjectId, $subjectRevision, 'pending');
        $noShows = count(array_filter(array_column($this->store->lines($operator, $subjectId), 'no_show')));

        return sprintf('%s · %s %s, acordado %s%s · %s', SupplierDebt::title($invoice), $invoice['currency'], $invoice['total_amount'], $invoice['committed_amount'],
            $noShows === 0 ? '' : ' · con '.$noShows.' no-show', mb_substr($invoice['supplier']['name'], 0, 50));
    }

    public function execute(AuthorizedActor $actor, string $operationId, array $approval): void
    {
        $id = $approval['subject_id'];
        $invoice = $this->store->find($actor->operatorId, null, $id) ?? throw new FinanceNotFound;
        $this->debt->post($actor, $operationId, $invoice, $approval['id']);
        $this->operations->record($actor, FinanceOperation::derived($operationId, SupplierDebt::ENTITY, 'approved', $id, 1, ['approval_id' => $approval['id']]),
            [$invoice, $this->store->find($actor->operatorId, null, $id) ?? throw new FinanceConflict]);
    }
}
