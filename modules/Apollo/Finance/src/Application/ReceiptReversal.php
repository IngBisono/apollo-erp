<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Finance\Domain\FinanceClock;
use Apollo\Finance\Domain\ReceiptDraft;
use Apollo\Identity\Contracts\AuthorizedActor;

/** Compensates a receipt with another entry when a second person approves it. The receipt is never deleted. */
final readonly class ReceiptReversal implements ApprovedAction
{
    public const KIND = 'receipt_reversal';

    public const ENTITY = 'receipt';

    public function __construct(
        private FinanceOperations $operations,
        private ReceiptStore $store,
        private PostEntry $ledger,
        private ApplicationStore $applications,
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
        // Nothing else is applied while somebody decides.
        $this->store->hold($operator, $subjectId);
        $receipt = $this->current($operator, $subjectId, $subjectRevision);
        $applied = Cents::parse($receipt['amount']) - Cents::parse($receipt['unapplied_amount']);

        return sprintf('Reversar el cobro %s · %s %s · %s%s', $receipt['number'], $receipt['currency'], $receipt['amount'], mb_substr($receipt['customer']['name'], 0, 80),
            $applied === 0 ? '' : ' · retira '.Cents::format($applied).' aplicado a facturas');
    }

    public function execute(AuthorizedActor $actor, string $operationId, array $approval): void
    {
        $operator = $actor->operatorId;
        $id = $approval['subject_id'];
        // The invoices first, as everywhere else. Nothing new was applied since it was asked, but a part may have been released.
        $invoices = array_unique(array_column($this->applications->applied($operator, $id, null), 'invoice_id'));
        sort($invoices);
        foreach ($invoices as $invoice) {
            $this->notes->hold($operator, $invoice);
        }
        $this->store->hold($operator, $id);
        $receipt = $this->current($operator, $id, $approval['subject_revision']);
        // As in a credit note, the day of the approval in America/Santo_Domingo, never earlier than the receipt.
        $date = $this->clock->today()->orLater($receipt['receipt_date']);
        foreach ($this->applications->applied($operator, $id, null) as $application) {
            $this->settlement->release($actor, $operationId, $application, Cents::parse($application['applied_amount']), $date, $approval);
        }
        $box = ReceiptDraft::box($receipt['method'], $receipt['currency']);
        $name = mb_substr($receipt['customer']['name'], 0, 200);
        $entry = $this->ledger->reverse(FinanceOperation::derived($operationId, 'entry', 'posted', $id, 1, [])->operationId,
            new EntryDraft($box, $date, $receipt['currency'], mb_substr('Reverso de '.$receipt['number'].': '.$name, 0, 200),
                [EntryLine::debit(ReceiptDraft::ADVANCES, $receipt['amount'], $name), EntryLine::credit($box, $receipt['amount'], $name)], $receipt['branch_id']),
            $receipt['entry_id'], 0);
        $this->store->reverse($operator, $id, ['approval_id' => $approval['id'], 'entry_id' => $entry['id'], 'reversal_date' => $date->value,
            'reversed_by_user_id'                            => $actor->userId, 'reversed_at' => gmdate('c')]);
        $this->operations->record($actor, FinanceOperation::derived($operationId, self::ENTITY, 'reversed', $id, $receipt['revision'], ['approval_id' => $approval['id']]),
            [$receipt, $this->store->find($operator, null, $id) ?? throw new FinanceConflict]);
    }

    private function current(string $operator, string $id, int $revision): array
    {
        $receipt = $this->store->find($operator, null, $id) ?? throw new FinanceNotFound;

        return $receipt['status'] === 'registered' && $receipt['revision'] === $revision ? $receipt : throw new FinanceConflict('The receipt is already reversed.');
    }
}
