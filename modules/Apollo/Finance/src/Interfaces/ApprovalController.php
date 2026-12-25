<?php

declare(strict_types=1);

namespace Apollo\Finance\Interfaces;

use Apollo\Finance\Application\Approvals;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final readonly class ApprovalController
{
    use HandlesFinanceRequests;

    public function __construct(private Approvals $approvals) {}

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, ['status' => ['sometimes', 'required', 'in:pending,approved,rejected'], ...$this->pageRules()]);

            return $this->approvals->list($params, (int) ($params['page'] ?? 1));
        });
    }

    public function decide(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $input = $this->command($request, ['decision' => ['required', 'string', 'in:approved,rejected']]);

            return ['data' => $this->approvals->decide($input['operation_id'], $id, $input['expected_revision'], $input['decision'] === 'approved')];
        });
    }
}
