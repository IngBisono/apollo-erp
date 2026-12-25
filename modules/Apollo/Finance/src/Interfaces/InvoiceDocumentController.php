<?php

declare(strict_types=1);

namespace Apollo\Finance\Interfaces;

use Apollo\Finance\Application\InvoiceDocuments;
use Apollo\Finance\Domain\FinanceText;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

final readonly class InvoiceDocumentController
{
    use HandlesFinanceRequests;

    public function __construct(private InvoiceDocuments $documents) {}

    public function download(Request $request, string $id): Response
    {
        return $this->guard(function () use ($request, $id): Response {
            $input = $this->body($request, ['operation_id' => ['required', 'string', 'regex:/^'.FinanceText::UUID.'$/D']], 4096);
            ['filename' => $filename, 'pdf' => $pdf] = $this->documents->download($input['operation_id'], $id);

            return response($pdf, 200, [
                'Content-Type'        => 'application/pdf',
                'Content-Disposition' => 'attachment; filename="'.$filename.'"',
            ]);
        });
    }
}
