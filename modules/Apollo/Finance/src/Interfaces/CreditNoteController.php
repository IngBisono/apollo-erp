<?php

declare(strict_types=1);

namespace Apollo\Finance\Interfaces;

use Apollo\Finance\Application\CreditNotes;
use Apollo\Finance\Domain\InvoiceRequest;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use InvalidArgumentException;

final readonly class CreditNoteController
{
    use HandlesFinanceRequests;

    /** Room for every service of the largest invoice. */
    private const MAX_BYTES = 100_000;

    public function __construct(private CreditNotes $notes) {}

    /** Only asks for it: another person decides. */
    public function request(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $input = $this->command($request, [
                'invoice_id'  => $this->idRules(), 'reason' => ['required', 'string', 'max:500'],
                'service_ids' => ['sometimes', 'required', 'array', 'list'], 'void' => ['sometimes', 'required', 'boolean:strict', 'accepted'],
            ], creates: true, maxBytes: self::MAX_BYTES);
            if (isset($input['service_ids']) === isset($input['void'])) {
                throw new InvalidArgumentException('Choose the services or the whole invoice.');
            }

            return ['data' => $this->notes->request($input['operation_id'], $input['invoice_id'],
                isset($input['void']) ? null : InvoiceRequest::ids($input['service_ids']), $input['reason'])];
        });
    }

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, ['status' => ['sometimes', 'required', 'in:pending,issued,rejected'],
                'invoice_id'                           => ['sometimes', ...$this->idRules()], ...$this->pageRules()]);

            return $this->notes->list($params, (int) ($params['page'] ?? 1));
        });
    }

    public function show(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $this->query($request, []);

            return ['data' => $this->notes->find($id)];
        });
    }
}
