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
        $credited = $this->invoices->credited($operator, [$invoice['id']])[$invoice['id']] ?? '0.00';
        $date = $this->date($note);
        $name = mb_substr($note['customer']['name'], 0, 200);
        $entry = $this->ledger->reverse(FinanceOperation::derived($operationId, 'entry', 'posted', $id, 1, [])->operationId,
            new EntryDraft(self::JOURNAL, $date, $note['currency'], mb_substr('Nota de crédito de '.$invoice['number'].': '.$name, 0, 200),
                [EntryLine::debit('income', $note['total_amount'], 'Servicios'), EntryLine::credit('receivable', $note['total_amount'], $name)], $note['branch_id']),
            $invoice['entry_id'], Cents::parse($credited));
        $this->store->issue($operator, $id, ['entry_id' => $entry['id'], 'note_date' => $date->value, 'notice' => InvoiceDraft::NOTICE,
            'issued_by_user_id'                         => $actor->userId, 'issued_at' => gmdate('c')]);
        $this->operations->record($actor, FinanceOperation::derived($operationId, self::KIND, 'issued', $id, 1, ['approval_id' => $approval['id']]),
            [$note, [...$this->store->find($operator, null, $id) ?? throw new FinanceConflict, 'revision' => 2]]);
    }

    /**
     * The note exists since it is approved, so it takes that day and nobody chooses it: neither a request that waited
     * nor a person can place it in another month. It is never earlier than its invoice.
     *
     * @param  array<string, mixed>  $note
     */
    public function date(array $note): BusinessDate
    {
        $today = $this->clock->today();

        return $today->value < $note['invoice_date'] ? BusinessDate::on($note['invoice_date']) : $today;
    }
}
