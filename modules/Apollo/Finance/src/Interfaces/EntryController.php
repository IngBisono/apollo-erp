<?php

declare(strict_types=1);

namespace Apollo\Finance\Interfaces;

use Apollo\Finance\Application\Entries;
use Apollo\Finance\Domain\FinanceText;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/** Read only: an entry is always the result of a finance document or operation. */
final readonly class EntryController
{
    use HandlesFinanceRequests;

    public function __construct(private Entries $entries) {}

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [...$this->dateRangeRules(),
                'journal' => ['sometimes', 'required', 'string', 'regex:/^'.FinanceText::ROLE.'$/D'], ...$this->pageRules()]);

            return $this->entries->list($params, (int) ($params['page'] ?? 1));
        });
    }

    public function show(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $this->query($request, []);

            return ['data' => $this->entries->find($id)];
        });
    }
}
