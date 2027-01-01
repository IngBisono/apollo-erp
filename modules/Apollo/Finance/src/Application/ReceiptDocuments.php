<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\InvoiceDocument;
use Apollo\Finance\Domain\ReceiptDocument;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Reservations\Contracts\BillableServices;
use Apollo\Reservations\Contracts\CompanyDetails;

/**
 * The PDF of a receipt. The first download fixes it and every download is recorded with who made it. Reversing the
 * receipt later gives it a second version marked as reversed, while keeping the earlier version for earlier records.
 */
final readonly class ReceiptDocuments
{
    public function __construct(
        private FinanceOperations $operations,
        private Receipts $receipts,
        private ReceiptStore $store,
        private DocumentStore $documents,
        private InvoiceRenderer $renderer,
        private CompanyDetails $company,
        private BillableServices $services,
    ) {}

    /** @return array{filename: string, pdf: string} */
    public function download(string $operationId, string $receiptId): array
    {
        // Whoever can see the receipt can download it, with the same branch scope.
        $receipt = $this->receipts->find($receiptId);
        $operation = FinanceOperation::create($operationId, 'receipt_document', 'downloaded', ['receipt_id' => $receiptId]);
        $recorded = $this->operations->run($operation, FinanceOperations::VIEW, function (AuthorizedActor $actor) use ($receiptId): array {
            // Reversing the receipt takes the same lock, so a reversal committed right before is never missed.
            $this->store->hold($actor->operatorId, $receiptId);
            $current = $this->receipts->find($receiptId);
            $key = ['receipt_id' => $receiptId, 'revision' => $current['revision']];
            if (! $this->documents->exists($actor->operatorId, $key)) {
                ['company' => $company, 'logo' => $logo] = $this->company->of($actor->operatorId);
                $reservationId = $current['customer']['reservation_id'];
                $reservationCode = $reservationId === null ? null : ($this->services->customer($actor->operatorId, null, $reservationId)['reservation_code'] ?? null);
                $this->documents->add($actor, $key, $this->renderer->renderReceipt(ReceiptDocument::of($current, $company, $reservationCode), $logo));
            }

            return [null, $key];
        }, operatorWide: false);

        return [
            'filename' => InvoiceDocument::filename('recibo', $receipt['number']),
            'pdf'      => $this->documents->pdf($this->operations->reader()->operatorId, ['receipt_id' => $receiptId, 'revision' => $recorded['revision']]),
        ];
    }
}
