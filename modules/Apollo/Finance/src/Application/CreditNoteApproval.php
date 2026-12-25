<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Finance\Domain\FinanceClock;
use Apollo\Finance\Domain\InvoiceDraft;
use Apollo\Identity\Contracts\AuthorizedActor;

/** Issues a requested credit note when a second person approves it. */
final readonly class CreditNoteApproval implements ApprovedAction
{
    public const KIND = 'credit_note';

    public const JOURNAL = 'credit_notes';

    public function __construct(
        private FinanceOperations $operations,
        private CreditNoteStore $store,
        private InvoiceStore $invoices,
        private ApplicationStore $applications,
        private ReceiptStore $receipts,
        private Settlement $settlement,
        private PostEntry $ledger,
        private FinanceClock $clock,
    ) {}

    public function kind(): string
    {
        return self::KIND;
    }

    public function describe(string $operator, string $subjectId, int $subjectRevision): string
    {
        $note = $this->store->subject($operator, $subjectId) ?? throw new FinanceNotFound;

        return sprintf('%s %s · %s %s · %s', $note['voids_invoice'] ? 'Anular la factura' : 'Nota de crédito de la factura', $note['invoice_number'],
            $note['currency'], $note['total_amount'], mb_substr($note['customer_name'], 0, 100));
    }

    public function execute(AuthorizedActor $actor, string $operationId, array $approval): void
    {
        $operator = $actor->operatorId;
        $id = $approval['subject_id'];
        $note = $this->store->find($operator, null, $id) ?? throw new FinanceNotFound;
        $this->store->hold($operator, $note['invoice_id']);
        if (array_filter(array_column($this->store->lines($operator, $id), 'credit_note_id')) !== []) {
            throw new FinanceConflict('A line is credited only once.');
        }
        $invoice = $this->invoices->find($operator, null, $note['invoice_id']) ?? throw new FinanceNotFound;
        $date = $this->date($note);
        $settled = $this->release($actor, $operationId, $invoice, Cents::parse($note['total_amount']), $date, $approval);
        $name = mb_substr($note['customer']['name'], 0, 200);
        $entry = $this->ledger->reverse(FinanceOperation::derived($operationId, 'entry', 'posted', $id, 1, [])->operationId,
            new EntryDraft(self::JOURNAL, $date, $note['currency'], mb_substr('Nota de crédito de '.$invoice['number'].': '.$name, 0, 200),
                [EntryLine::debit('income', $note['total_amount'], 'Servicios'), EntryLine::credit('receivable', $note['total_amount'], $name)], $note['branch_id']),
            $invoice['entry_id'], $settled);
        $this->store->issue($operator, $id, ['entry_id' => $entry['id'], 'note_date' => $date->value, 'notice' => InvoiceDraft::NOTICE,
            'issued_by_user_id'                         => $actor->userId, 'issued_at' => gmdate('c')]);
        $this->operations->record($actor, FinanceOperation::derived($operationId, self::KIND, 'issued', $id, 1, ['approval_id' => $approval['id']]),
            [$note, [...$this->store->find($operator, null, $id) ?? throw new FinanceConflict, 'revision' => 2]]);
    }

    /**
     * Crediting what was already paid returns the excess to the customer, from the last application to the first.
     *
     * @return int Cents of the invoice settled just before the note.
     */
    private function release(AuthorizedActor $actor, string $operationId, array $invoice, int $credit, BusinessDate $date, array $approval): int
    {
        $settled = $this->settlement->settled($actor->operatorId, $invoice['id']);
        $excess = max($settled + $credit - Cents::parse($invoice['total_amount']), 0);
        if ($excess === 0) {
            return $settled;
        }
        $applications = $this->applications->applied($actor->operatorId, null, $invoice['id']);
        $receipts = array_unique(array_column($applications, 'receipt_id'));
        sort($receipts);
        foreach ($receipts as $receipt) {
            $this->receipts->hold($actor->operatorId, $receipt);
        }
        $left = $excess;
        foreach ($applications as $application) {
            $cents = min($left, Cents::parse($application['applied_amount']));
            if ($cents > 0) {
                $this->settlement->release($actor, $operationId, $application, $cents, $date, $approval);
                $left -= $cents;
            }
        }

        return $settled - $excess;
    }

    /**
     * The note exists since it is approved, so it takes that day and nobody chooses it: neither a request that waited
     * nor a person can place it in another month. It is never earlier than its invoice.
     *
     * @param  array<string, mixed>  $note
     */
    public function date(array $note): BusinessDate
    {
        return $this->clock->today()->orLater($note['invoice_date']);
    }
}
