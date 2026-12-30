<?php

declare(strict_types=1);

namespace Apollo\Finance\Interfaces;

use Apollo\Finance\Application\Payables;
use Apollo\Finance\Domain\EntryDraft;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/** What is left to pay to suppliers, by invoice, age and statement. */
final readonly class PayableController
{
    use HandlesFinanceRequests;

    public function __construct(private Payables $payables) {}

    public function balances(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, ['invoice_id' => ['sometimes', ...$this->idRules()], 'supplier_id' => ['sometimes', ...$this->idRules()],
                'currency'                                 => ['sometimes', ...$this->currencyRules()], 'status' => ['sometimes', 'required', 'in:open,settled'],
                ...$this->dateRangeRules(), ...$this->pageRules()]);

            return $this->payables->invoices($params, (int) ($params['page'] ?? 1));
        });
    }

    public function statement(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, ['supplier_id' => $this->idRules(), 'currency' => $this->currencyRules(), ...$this->dateRangeRules(), ...$this->pageRules()]);

            return $this->payables->statement($params, (int) ($params['page'] ?? 1));
        });
    }

    public function aging(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, ['supplier_id' => ['sometimes', ...$this->idRules()], 'currency' => ['sometimes', ...$this->currencyRules()], ...$this->pageRules()]);

            return $this->payables->aging($params, (int) ($params['page'] ?? 1));
        });
    }

    /** @return list<string> */
    private function currencyRules(): array
    {
        return ['required', 'string', 'in:'.implode(',', EntryDraft::CURRENCIES)];
    }
}
