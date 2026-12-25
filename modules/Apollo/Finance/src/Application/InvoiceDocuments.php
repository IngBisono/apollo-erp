<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\InvoiceDocument;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Reservations\Contracts\CompanyDetails;

/** The PDF of an issued invoice. The first download fixes it and every download is recorded with who made it. */
final readonly class InvoiceDocuments
{
    public function __construct(
        private FinanceOperations $operations,
        private Invoices $invoices,
        private InvoiceDocumentStore $documents,
        private InvoiceRenderer $renderer,
        private CompanyDetails $company,
    ) {}

    /** @return array{filename: string, pdf: string} */
    public function download(string $operationId, string $invoiceId): array
    {
        // Whoever can see the invoice can download it. It never changes, so it can be read before the transaction.
        $invoice = $this->invoices->find($invoiceId);
        $operation = FinanceOperation::create($operationId, 'invoice_document', 'downloaded', ['invoice_id' => $invoiceId]);
        $this->operations->run($operation, FinanceOperations::VIEW, function (AuthorizedActor $actor) use ($invoice, $invoiceId): array {
            $this->documents->lock($actor->operatorId, $invoiceId);
            if (! $this->documents->exists($actor->operatorId, $invoiceId)) {
                ['company' => $company, 'logo' => $logo] = $this->company->of($actor->operatorId);
                $this->documents->add($actor, $invoiceId, $this->renderer->render(InvoiceDocument::of($invoice, $company), $logo));
            }

            return [null, ['invoice_id' => $invoiceId, 'revision' => 1]];
        }, operatorWide: false);

        return [
            'filename' => 'factura-'.trim((string) preg_replace('/[^A-Za-z0-9]+/', '-', $invoice['number']), '-').'.pdf',
            'pdf'      => $this->documents->pdf($this->operations->reader()->operatorId, $invoiceId),
        ];
    }
}
