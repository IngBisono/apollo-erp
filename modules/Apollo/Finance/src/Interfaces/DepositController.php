<?php

declare(strict_types=1);

namespace Apollo\Finance\Interfaces;

use Apollo\Finance\Application\Deposits;
use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\DepositDraft;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final readonly class DepositController
{
    use HandlesFinanceRequests;

    public function __construct(private Deposits $deposits) {}

    public function register(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $input = $this->command($request, [...$this->treasuryRules(), 'amount' => ['required', 'string', 'max:20'], 'deposit_date' => $this->dateRules(),
                'reference'                                                        => ['required', 'string', 'max:120']], creates: true);

            return ['data' => $this->deposits->register($input['operation_id'],
                new DepositDraft($input['branch_id'], $input['currency'], $input['amount'], BusinessDate::on($input['deposit_date']), $input['reference']))];
        }, [FinanceConflict::RATE_MISSING, FinanceConflict::PERIOD_NOT_OPEN, FinanceConflict::CASH_DAY_CLOSED, FinanceConflict::CASH_INSUFFICIENT]);
    }

    public function requestReversal(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $input = $this->command($request, ['reason' => ['required', 'string', 'max:500']]);

            return ['data' => $this->deposits->requestReversal($input['operation_id'], $id, $input['expected_revision'], $input['reason'])];
        });
    }

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [...array_map(static fn (array $rules): array => ['sometimes', ...$rules], $this->treasuryRules()),
                'status' => ['sometimes', 'required', 'in:registered,reversed'], ...$this->dateRangeRules(), ...$this->pageRules()]);

            return $this->deposits->list($params, (int) ($params['page'] ?? 1));
        });
    }

    public function show(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $this->query($request, []);

            return ['data' => $this->deposits->find($id)];
        });
    }
}
