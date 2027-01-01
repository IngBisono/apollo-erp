<?php

declare(strict_types=1);

namespace Apollo\Finance\Interfaces;

use Apollo\Finance\Application\CreditNoteDocuments;
use Apollo\Finance\Application\InvoiceDocuments;
use Apollo\Finance\Application\ReceiptDocuments;
use Apollo\Finance\Domain\FinanceText;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

final readonly class InvoiceDocumentController
{
    use HandlesFinanceRequests;

    public function __construct(
        private InvoiceDocuments $invoices,
        private CreditNoteDocuments $notes,
        private ReceiptDocuments $receipts,
    ) {}

    public function download(Request $request, string $id): Response
    {
        return $this->file($request, $id, $this->invoices->download(...));
    }

    public function downloadNote(Request $request, string $id): Response
    {
        return $this->file($request, $id, $this->notes->download(...));
    }

    public function downloadReceipt(Request $request, string $id): Response
    {
        return $this->file($request, $id, $this->receipts->download(...));
    }

    /** @param callable(string, string): array{filename: string, pdf: string} $download */
    private function file(Request $request, string $id, callable $download): Response
    {
        return $this->guard(function () use ($request, $id, $download): Response {
            $input = $this->body($request, ['operation_id' => ['required', 'string', 'regex:/^'.FinanceText::UUID.'$/D']], 4096);
            ['filename' => $filename, 'pdf' => $pdf] = $download($input['operation_id'], $id);

            return response($pdf, 200, [
                'Content-Type'        => 'application/pdf',
                'Content-Disposition' => 'attachment; filename="'.$filename.'"',
            ]);
        });
    }
}
