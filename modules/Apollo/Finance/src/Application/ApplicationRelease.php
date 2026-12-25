<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\FinanceClock;
use Apollo\Identity\Contracts\AuthorizedActor;

/** Undoes a mistaken application when a second person approves it. The money stays in Apollo, but the debt of the customer comes back. */
final readonly class ApplicationRelease implements ApprovedAction
{
    public const KIND = 'application_release';

    public const ENTITY = 'receipt_application';

    public function __construct(
        private ApplicationStore $store,
        private ReceiptStore $receipts,
        private CreditNoteStore $notes,
        private Settlement $settlement,
        private FinanceClock $clock,
    ) {}

    public function kind(): string
    {
        return self::KIND;
    }

    public function describe(string $operator, string $subjectId, int $subjectRevision): string
    {
        $application = $this->current($operator, $subjectId, $subjectRevision);

        return sprintf('Retirar %s %s del cobro %s aplicado a la factura %s · %s', $application['currency'], $application['applied_amount'],
            $application['receipt_number'], $application['invoice_number'], mb_substr($application['customer_name'], 0, 80));
    }

    public function execute(AuthorizedActor $actor, string $operationId, array $approval): void
    {
        $application = $this->current($actor->operatorId, $approval['subject_id'], $approval['subject_revision']);
        $this->notes->hold($actor->operatorId, $application['invoice_id']);
        $this->receipts->hold($actor->operatorId, $application['receipt_id']);
        $application = $this->current($actor->operatorId, $application['id'], $approval['subject_revision']);
        $this->settlement->release($actor, $operationId, $application, Cents::parse($application['applied_amount']), $this->clock->today(), $approval);
    }

    /** A credit note may have taken back a part since it was asked. */
    private function current(string $operator, string $id, int $revision): array
    {
        $application = $this->store->find($operator, null, $id) ?? throw new FinanceNotFound;

        return $application['status'] === 'applied' && $application['revision'] === $revision ? $application : throw new FinanceConflict('The application changed.');
    }
}
