<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\InvoiceDocument;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Reservations\Contracts\CompanyDetails;

/** The only PDF of an approved credit note. The first download fixes it and every download is recorded. */
final readonly class CreditNoteDocuments
{
    public function __construct(
        private FinanceOperations $operations,
        private CreditNotes $notes,
        private CreditNoteStore $store,
        private DocumentStore $documents,
        private InvoiceRenderer $renderer,
        private CompanyDetails $company,
    ) {}

    /** @return array{filename: string, pdf: string} */
    public function download(string $operationId, string $noteId): array
    {
        // Whoever can see the note can download it. Once approved it never changes.
        $note = $this->notes->find($noteId);
        if ($note['status'] !== 'issued') {
            throw new FinanceConflict('Only an approved credit note has a document.');
        }
        $key = ['note_id' => $noteId];
        $operation = FinanceOperation::create($operationId, 'credit_note_document', 'downloaded', $key);
        $this->operations->run($operation, FinanceOperations::VIEW, function (AuthorizedActor $actor) use ($note, $key): array {
            $this->store->hold($actor->operatorId, $note['invoice_id']);
            if (! $this->documents->exists($actor->operatorId, $key)) {
                ['company' => $company, 'logo' => $logo] = $this->company->of($actor->operatorId);
                $this->documents->add($actor, $key, $this->renderer->render(InvoiceDocument::ofNote($note, $company), $logo));
            }

            return [null, [...$key, 'revision' => 1]];
        }, operatorWide: false);

        return ['filename' => InvoiceDocument::filename('nota-de-credito', $note['number']), 'pdf' => $this->documents->pdf($this->operations->reader()->operatorId, $key)];
    }
}
