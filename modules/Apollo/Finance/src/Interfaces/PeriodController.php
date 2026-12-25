<?php

declare(strict_types=1);

namespace Apollo\Finance\Interfaces;

use Apollo\Finance\Application\Approvals;
use Apollo\Finance\Application\Periods;
use Apollo\Finance\Domain\AccountingMonth;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final readonly class PeriodController
{
    use HandlesFinanceRequests;

    public function __construct(private Periods $periods, private Approvals $approvals) {}

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, ['status' => ['sometimes', 'required', 'in:open,closed'], ...$this->pageRules()]);

            return $this->periods->list($params, (int) ($params['page'] ?? 1));
        });
    }

    public function history(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $params = $this->query($request, $this->pageRules());

            return $this->periods->history($id, (int) ($params['page'] ?? 1));
        });
    }

    public function open(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $input = $this->command($request, ['month' => ['required', 'string', 'regex:/^'.AccountingMonth::MONTH.'$/D']], creates: true);

            return ['data' => $this->periods->open($input['operation_id'], new AccountingMonth($input['month']))];
        });
    }

    public function close(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $input = $this->command($request, []);

            return ['data' => $this->periods->close($input['operation_id'], $id, $input['expected_revision'])];
        });
    }

    /** Only asks for it: another person decides. */
    public function requestReopening(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $input = $this->command($request, ['reason' => ['required', 'string', 'max:500']]);

            return ['data' => $this->approvals->request($input['operation_id'], Periods::REOPENING, $id, $input['expected_revision'], $input['reason'])];
        });
    }
}
