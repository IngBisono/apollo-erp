<?php

declare(strict_types=1);

namespace Apollo\Finance\Interfaces;

use Apollo\Finance\Application\Treasury;
use Apollo\Finance\Domain\TreasuryBox;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final readonly class TreasuryController
{
    use HandlesFinanceRequests;

    public function __construct(private Treasury $treasury) {}

    public function boxes(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $this->query($request, []);

            return ['data' => $this->treasury->boxes()];
        });
    }

    public function movements(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [...$this->treasuryRules(), 'type' => ['required', 'string', 'in:'.implode(',', TreasuryBox::TYPES)], ...$this->dateRangeRules(), ...$this->pageRules()]);

            return $this->treasury->movements(new TreasuryBox($params['branch_id'], $params['type'], $params['currency']), $params, (int) ($params['page'] ?? 1));
        });
    }
}
