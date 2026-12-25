<?php

declare(strict_types=1);

namespace Apollo\Finance\Interfaces;

use Apollo\Finance\Application\CashClosings;
use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\CashCount;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final readonly class CashClosingController
{
    use HandlesFinanceRequests;

    public function __construct(private CashClosings $closings) {}

    public function close(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $input = $this->command($request, [...$this->treasuryRules(), 'closing_date' => $this->dateRules(), 'counted_amount' => ['required', 'string', 'max:20']], creates: true);

            return ['data' => $this->closings->close($input['operation_id'],
                new CashCount($input['branch_id'], $input['currency'], BusinessDate::on($input['closing_date']), $input['counted_amount']))];
        }, [FinanceConflict::CASH_DAY_CLOSED]);
    }

    public function requestAdjustment(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $input = $this->command($request, ['reason' => ['required', 'string', 'max:500']]);

            return ['data' => $this->closings->requestAdjustment($input['operation_id'], $id, $input['expected_revision'], $input['reason'])];
        });
    }

    public function requestReopening(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $input = $this->command($request, ['reason' => ['required', 'string', 'max:500']]);

            return ['data' => $this->closings->requestReopening($input['operation_id'], $id, $input['expected_revision'], $input['reason'])];
        });
    }

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [...array_map(static fn (array $rules): array => ['sometimes', ...$rules], $this->treasuryRules()),
                'status' => ['sometimes', 'required', 'in:closed,reopened'], ...$this->dateRangeRules(), ...$this->pageRules()]);

            return $this->closings->list($params, (int) ($params['page'] ?? 1));
        });
    }

    public function show(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $this->query($request, []);

            return ['data' => $this->closings->find($id)];
        });
    }
}
