<?php

declare(strict_types=1);

namespace Apollo\Finance\Interfaces;

use Apollo\Finance\Application\ExchangeRates;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\ExchangeRate;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final readonly class ExchangeRateController
{
    use HandlesFinanceRequests;

    private const RATE = ['required', 'string', 'regex:/^'.ExchangeRate::RATE.'$/D'];

    public function __construct(private ExchangeRates $rates) {}

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [...$this->dateRangeRules(), 'status' => ['sometimes', 'required', 'in:proposed,approved'], ...$this->pageRules()]);

            return $this->rates->list($params, (int) ($params['page'] ?? 1));
        });
    }

    public function show(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $this->query($request, []);

            return ['data' => $this->rates->find($id)];
        });
    }

    public function history(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $params = $this->query($request, $this->pageRules());

            return $this->rates->history($id, (int) ($params['page'] ?? 1));
        });
    }

    public function propose(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $input = $this->command($request, ['rate_date' => $this->dateRules(), 'rate' => self::RATE], creates: true);

            return ['data' => $this->rates->propose($input['operation_id'], BusinessDate::on($input['rate_date']), new ExchangeRate($input['rate']))];
        });
    }

    public function revise(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $input = $this->command($request, ['rate' => self::RATE]);

            return ['data' => $this->rates->revise($input['operation_id'], $id, $input['expected_revision'], new ExchangeRate($input['rate']))];
        });
    }

    public function approve(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $input = $this->command($request, []);

            return ['data' => $this->rates->approve($input['operation_id'], $id, $input['expected_revision'])];
        });
    }
}
