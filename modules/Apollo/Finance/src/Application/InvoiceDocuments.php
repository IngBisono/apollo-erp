<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\InvoiceDocument;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Reservations\Contracts\CompanyDetails;

/**
 * The PDF of an issued invoice. The first download fixes it and every download is recorded with who made it. Each
 * credit note approved later gives it one more version, so the number of notes says which one is the last.
 */
final readonly class InvoiceDocuments
{
    public function __construct(
        private FinanceOperations $operations,
        private Invoices $invoices,
        private CreditNoteStore $notes,
        private DocumentStore $documents,
        private InvoiceRenderer $renderer,
        private CompanyDetails $company,
    ) {}

    /** @return array{filename: string, pdf: string} */
    public function download(string $operationId, string $invoiceId): array
    {
        // Whoever can see the invoice can download it. It never changes, so it can be read before the transaction.
        $invoice = $this->invoices->find($invoiceId);
        $operation = FinanceOperation::create($operationId, 'invoice_document', 'downloaded', ['invoice_id' => $invoiceId]);
        $recorded = $this->operations->run($operation, FinanceOperations::VIEW, function (AuthorizedActor $actor) use ($invoice, $invoiceId): array {
            // The approval of a note takes the same lock, so its mark is never missing from what is read here.
            $this->notes->hold($actor->operatorId, $invoiceId);
            $notes = $this->notes->issued($actor->operatorId, $invoiceId);
            $key = ['invoice_id' => $invoiceId, 'credit_notes' => count($notes)];
            if (! $this->documents->exists($actor->operatorId, $key)) {
                ['company' => $company, 'logo' => $logo] = $this->company->of($actor->operatorId);
                $this->documents->add($actor, $key, $this->renderer->render(InvoiceDocument::of($invoice, $company, $notes), $logo));
            }

            return [null, [...$key, 'revision' => 1]];
        }, operatorWide: false);

        return [
            'filename' => InvoiceDocument::filename('factura', $invoice['number']),
            // The downloads recorded before the notes had versions do not say which one they took: it was the first.
            'pdf'      => $this->documents->pdf($this->operations->reader()->operatorId, ['invoice_id' => $invoiceId, 'credit_notes' => $recorded['credit_notes'] ?? 0]),
        ];
    }
}
