<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Finance\Domain\ReceiptDraft;
use Apollo\Identity\Contracts\AuthorizedActor;

/** Moves money between the advance of a customer and the receivable of an invoice. The caller already holds the invoice and then the receipt. */
final readonly class Settlement
{
    public const JOURNAL = 'general';

    public function __construct(
        private FinanceOperations $operations,
        private ApplicationStore $store,
        private ReceiptStore $receipts,
        private InvoiceStore $invoices,
        private PostEntry $ledger,
    ) {}

    /** Cents of the invoice that were credited or paid. */
    public function settled(string $operator, string $invoiceId): int
    {
        return Cents::parse($this->invoices->credited($operator, [$invoiceId])[$invoiceId] ?? '0.00')
            + array_sum(array_map(Cents::parse(...), array_column($this->store->applied($operator, null, $invoiceId), 'applied_amount')));
    }

    /**
     * Takes back cents of an application. The money is owed to the customer again.
     *
     * @param  array<string, mixed>  $application
     * @param  array<string, mixed>  $approval  The one that makes it necessary.
     */
    public function release(AuthorizedActor $actor, string $operationId, array $application, int $cents, BusinessDate $date, array $approval): void
    {
        $operator = $actor->operatorId;
        $id = $application['id'];
        $receipt = $this->receipts->find($operator, null, $application['receipt_id']) ?? throw new FinanceNotFound;
        $invoice = $this->invoices->find($operator, null, $application['invoice_id']) ?? throw new FinanceNotFound;
        $date = $date->orLater($application['application_date']);
        // One decision may release several applications.
        $operation = FinanceOperation::derived($operationId.'.'.$id, ApplicationRelease::ENTITY, 'released', $id, $application['revision'], ['approval_id' => $approval['id'], 'amount' => Cents::format($cents)]);
        $entry = $this->post($operator, FinanceOperation::derived($operation->operationId, 'entry', 'posted', $id, 1, [])->operationId, $receipt, $invoice, $cents, $date, applies: false);
        $this->store->release($operator, ['id' => $operation->operationId, 'application_id' => $id, 'receipt_id' => $receipt['id'], 'invoice_id' => $invoice['id'], 'approval_id' => $approval['id'],
            'entry_id'                         => $entry['id'], 'amount' => Cents::format($cents), 'release_date' => $date->value, 'released_by_user_id' => $actor->userId, 'released_at' => gmdate('c')]);
        $this->operations->record($actor, $operation, [$application, $this->store->find($operator, null, $id) ?? throw new FinanceConflict]);
    }

    /** @param array<string, mixed> $receipt @param array<string, mixed> $invoice */
    public function post(string $operator, string $operationId, array $receipt, array $invoice, int $cents, BusinessDate $date, bool $applies): array
    {
        $amount = Cents::format($cents);
        $name = mb_substr($invoice['customer']['name'], 0, 200);
        $used = Cents::parse($receipt['amount']) - Cents::parse($receipt['unapplied_amount']);
        $settled = $this->settled($operator, $invoice['id']);

        // The branch of the invoice, where its receivable was opened.
        return $this->ledger->settle($operationId, new EntryDraft(self::JOURNAL, $date, $invoice['currency'], sprintf($applies ? 'Aplicación de %s a %s' : 'Retiro de %s aplicado a %s', $receipt['number'], $invoice['number']),
            $applies ? [EntryLine::debit(ReceiptDraft::ADVANCES, $amount, $name), EntryLine::credit('receivable', $amount, $name)]
                : [EntryLine::credit(ReceiptDraft::ADVANCES, $amount, $name), EntryLine::debit('receivable', $amount, $name)], $invoice['branch_id']),
            $receipt['entry_id'], $applies ? $used : $used - $cents, $invoice['entry_id'], $applies ? $settled : $settled - $cents);
    }
}
