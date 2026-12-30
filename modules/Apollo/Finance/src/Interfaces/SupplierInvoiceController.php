<?php

declare(strict_types=1);

namespace Apollo\Finance\Interfaces;

use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\PayableServices;
use Apollo\Finance\Application\SupplierInvoices;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\FinanceText;
use Apollo\Finance\Domain\ServicePeriod;
use Apollo\Finance\Domain\SupplierInvoiceRequest;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use InvalidArgumentException;

final readonly class SupplierInvoiceController
{
    use HandlesFinanceRequests;

    /** Room for the largest selection of services. */
    private const MAX_BYTES = 200_000;

    public function __construct(private SupplierInvoices $invoices, private PayableServices $services) {}

    public function pending(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [...$this->periodRules(), 'supplier_id' => ['sometimes', ...$this->idRules()], 'currency' => ['sometimes', ...$this->currencyRules()],
                'branch_id'                                                          => ['sometimes', 'required', 'string', 'regex:/^'.FinanceText::BRANCH.'$/D'],
                'execution_status'                                                   => ['sometimes', 'required', 'in:completed,no_show'], ...$this->pageRules()]);

            return $this->services->pending(self::period($params), $params, (int) ($params['page'] ?? 1));
        });
    }

    public function exceptions(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [...$this->periodRules(), 'supplier_id' => ['sometimes', ...$this->idRules()], ...$this->pageRules()]);

            return $this->services->exceptions(self::period($params), $params['supplier_id'] ?? null, (int) ($params['page'] ?? 1));
        });
    }

    public function register(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $input = $this->command($request, [
                'supplier_id'      => $this->idRules(), 'number' => ['sometimes', 'required', 'string', 'max:60'], 'without_document' => ['sometimes', 'required', 'boolean:strict', 'accepted'],
                'invoice_date'     => $this->dateRules(), 'currency' => $this->currencyRules(), 'total_amount' => ['required', 'string', 'max:20'],
                'lines'            => ['required', 'array', 'list'], 'reason' => ['sometimes', 'required', 'string', 'max:500'],
            ], creates: true, maxBytes: self::MAX_BYTES);
            // The lack of a document is said, never deduced from an empty field.
            if (isset($input['number']) === isset($input['without_document'])) {
                throw new InvalidArgumentException('Write the number or say that there is no document.');
            }

            return ['data' => $this->invoices->register($input['operation_id'], new SupplierInvoiceRequest($input['supplier_id'], $input['number'] ?? null, BusinessDate::on($input['invoice_date']),
                $input['currency'], $input['total_amount'], SupplierInvoiceRequest::lines($input['lines']), $input['reason'] ?? null))];
        }, [FinanceConflict::RATE_MISSING, FinanceConflict::PERIOD_NOT_OPEN, FinanceConflict::INVOICE_NUMBER_REPEATED, FinanceConflict::SERVICE_INVOICED, FinanceConflict::SERVICE_CHANGED]);
    }

    public function requestVoid(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $input = $this->command($request, ['reason' => ['required', 'string', 'max:500']]);

            return ['data' => $this->invoices->requestVoid($input['operation_id'], $id, $input['expected_revision'], $input['reason'])];
        });
    }

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, ['status' => ['sometimes', 'required', 'in:pending,registered,rejected,voided'], 'supplier_id' => ['sometimes', ...$this->idRules()],
                'currency'                             => ['sometimes', ...$this->currencyRules()], ...$this->dateRangeRules(), ...$this->pageRules()]);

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

    /** @param array{from: string, to: string} $params */
    private static function period(array $params): ServicePeriod
    {
        return new ServicePeriod(BusinessDate::on($params['from']), BusinessDate::on($params['to']));
    }

    private function periodRules(): array
    {
        return array_fill_keys(['from', 'to'], $this->dateRules());
    }

    private function currencyRules(): array
    {
        return ['required', 'string', 'in:'.implode(',', EntryDraft::CURRENCIES)];
    }
}
