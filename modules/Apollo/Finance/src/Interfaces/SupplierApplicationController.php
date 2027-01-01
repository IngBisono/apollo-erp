<?php

declare(strict_types=1);

namespace Apollo\Finance\Interfaces;

use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\SupplierApplications;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final readonly class SupplierApplicationController
{
    use HandlesFinanceRequests;

    public function __construct(private SupplierApplications $applications) {}

    public function apply(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $input = $this->command($request, ['invoice_id' => $this->idRules(), 'amount' => ['required', 'string', 'max:20', 'not_in:0.00']], creates: true);

            return ['data' => $this->applications->apply($input['operation_id'], $id, $input['invoice_id'], $input['amount'])];
        }, [FinanceConflict::PERIOD_NOT_OPEN, FinanceConflict::OWN_INVOICE]);
    }

    public function applications(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [...$this->oneOf('payment_id', 'invoice_id'), ...$this->pageRules()]);

            return $this->applications->list(array_diff_key($params, ['page' => true]), (int) ($params['page'] ?? 1));
        });
    }

    public function requestRelease(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $input = $this->command($request, ['reason' => ['required', 'string', 'max:500']]);

            return ['data' => $this->applications->requestRelease($input['operation_id'], $id, $input['expected_revision'], $input['reason'])];
        });
    }
}
