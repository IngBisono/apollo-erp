<?php

declare(strict_types=1);

namespace Apollo\Finance\Interfaces;

use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\SupplierPayments;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\SupplierPaymentDraft;
use Apollo\Finance\Domain\TreasuryBox;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final readonly class SupplierPaymentController
{
    use HandlesFinanceRequests;

    public function __construct(private SupplierPayments $payments) {}

    public function register(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $input = $this->command($request, [
                ...$this->treasuryRules(), 'supplier_id' => $this->idRules(), 'method' => ['required', 'string', 'in:cash,transfer'],
                'payment_date'                           => $this->dateRules(), 'amount' => ['required', 'string', 'max:20'],
                'reference'                              => ['sometimes', 'required', 'string', 'max:120'], 'allocations' => ['present', 'array', 'list', 'max:50'],
            ], creates: true, maxBytes: 16384);

            return ['data' => $this->payments->register($input['operation_id'], new SupplierPaymentDraft($input['supplier_id'], $input['branch_id'], $input['currency'],
                $input['method'], BusinessDate::on($input['payment_date']), $input['amount'], $input['reference'] ?? null, $input['allocations']))];
        }, [FinanceConflict::OWN_INVOICE, FinanceConflict::RATE_MISSING, FinanceConflict::PERIOD_NOT_OPEN, FinanceConflict::CASH_DAY_CLOSED]);
    }

    public function requestReversal(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $input = $this->command($request, ['reason' => ['required', 'string', 'max:500']]);

            return ['data' => $this->payments->requestReversal($input['operation_id'], $id, $input['expected_revision'], $input['reason'])];
        });
    }

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [
                ...array_map(static fn (array $rules): array => ['sometimes', ...$rules], $this->treasuryRules()),
                'supplier_id' => ['sometimes', ...$this->idRules()], 'status' => ['sometimes', 'required', 'string', 'in:pending,posted,rejected,reversed'],
                ...$this->dateRangeRules(), ...$this->pageRules(),
            ]);

            return $this->payments->list($params, (int) ($params['page'] ?? 1));
        });
    }

    public function show(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $this->query($request, []);

            return ['data' => $this->payments->find($id)];
        });
    }

    public function affected(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $this->query($request, []);

            return ['data' => $this->payments->affected($id)];
        });
    }

    public function pendingCash(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [...$this->treasuryRules(), 'through' => $this->dateRules()]);
            $box = new TreasuryBox($params['branch_id'], 'cash', $params['currency']);

            return ['data' => ['pending' => $this->payments->pendingCash($box, BusinessDate::on($params['through']))]];
        });
    }
}
