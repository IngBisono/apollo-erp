<?php

declare(strict_types=1);

namespace Apollo\Finance\Interfaces;

use Apollo\Finance\Application\Invoices;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\FinanceText;
use Apollo\Finance\Domain\Fortnight;
use Apollo\Finance\Domain\InvoiceRequest;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use InvalidArgumentException;

final readonly class InvoiceController
{
    use HandlesFinanceRequests;

    /** Room for the largest selection of services. */
    private const MAX_BYTES = 100_000;

    private const FORTNIGHT = ['agency_id', 'currency', 'fortnight_start', 'branch_id', 'no_show_ids'];

    public function __construct(private Invoices $invoices) {}

    public function pending(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [
                'fortnight_start' => $this->fortnightRules(), 'agency_id' => ['sometimes', 'prohibits:customer', ...$this->idRules()],
                'customer'        => ['sometimes', 'required', 'in:direct'], 'currency' => ['sometimes', ...$this->currencyRules()],
                'branch_id'       => ['sometimes', ...$this->branchRules()], ...$this->pageRules(),
            ]);

            return $this->invoices->pending(new Fortnight($params['fortnight_start']), $params, (int) ($params['page'] ?? 1));
        });
    }

    public function preview(Request $request): JsonResponse
    {
        return $this->respond(fn (): array => ['data' => $this->invoices->preview($this->requested($this->body($request, $this->selectionRules(), self::MAX_BYTES)))]);
    }

    public function issue(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $input = $this->command($request, ['fingerprint' => ['required', 'string', 'regex:/^[a-f0-9]{64}$/D'], ...$this->selectionRules()],
                creates: true, maxBytes: self::MAX_BYTES);

            return ['data' => $this->invoices->issue($input['operation_id'], $this->requested($input), $input['fingerprint'])];
        });
    }

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, ['agency_id' => ['sometimes', ...$this->idRules()], 'currency' => ['sometimes', ...$this->currencyRules()],
                ...$this->dateRangeRules(), ...$this->pageRules()]);

            return $this->invoices->list($params, (int) ($params['page'] ?? 1));
        });
    }

    public function show(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $this->query($request, []);

            return ['data' => $this->invoices->find($id)];
        });
    }

    public function exceptions(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, $this->pageRules());

            return $this->invoices->exceptions((int) ($params['page'] ?? 1));
        });
    }

    private function requested(array $input): InvoiceRequest
    {
        $date = BusinessDate::on($input['invoice_date']);
        $fortnight = array_intersect_key($input, array_flip(self::FORTNIGHT));
        if (isset($input['service_ids'])) {
            return $fortnight === [] ? InvoiceRequest::ofServices($date, $input['service_ids']) : throw new InvalidArgumentException('Choose one kind of invoice.');
        }

        return InvoiceRequest::ofFortnight($date, $input['agency_id'], $input['currency'], new Fortnight($input['fortnight_start']),
            $input['branch_id'] ?? null, $input['no_show_ids'] ?? []);
    }

    private function selectionRules(): array
    {
        return [
            'invoice_date'    => $this->dateRules(),
            'service_ids'     => ['sometimes', 'required', 'array', 'list'],
            'agency_id'       => ['required_without:service_ids', ...array_slice($this->idRules(), 1)],
            'currency'        => ['required_without:service_ids', ...array_slice($this->currencyRules(), 1)],
            'fortnight_start' => ['required_without:service_ids', ...array_slice($this->fortnightRules(), 1)],
            'branch_id'       => ['sometimes', ...$this->branchRules()],
            'no_show_ids'     => ['sometimes', 'array', 'list'],
        ];
    }

    private function idRules(): array
    {
        return ['required', 'string', 'regex:/^'.FinanceText::UUID.'$/D'];
    }

    private function currencyRules(): array
    {
        return ['required', 'string', 'in:'.implode(',', EntryDraft::CURRENCIES)];
    }

    private function fortnightRules(): array
    {
        return ['required', 'string', 'regex:/^'.Fortnight::START.'$/D'];
    }

    private function branchRules(): array
    {
        return ['required', 'string', 'regex:/^'.FinanceText::BRANCH.'$/D'];
    }
}
