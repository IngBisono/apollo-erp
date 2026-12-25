<?php

declare(strict_types=1);

namespace Apollo\Finance\Interfaces;

use Apollo\Finance\Application\Applications;
use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\Receivables;
use Apollo\Finance\Domain\EntryDraft;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/** Paying invoices with what was received, and what is left to collect. */
final readonly class ReceivableController
{
    use HandlesFinanceRequests;

    public function __construct(private Applications $applications, private Receivables $receivables) {}

    public function apply(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $input = $this->command($request, ['invoice_id' => $this->idRules(), 'amount' => ['required', 'string', 'max:20', 'not_in:0.00']], creates: true);

            return ['data' => $this->applications->apply($input['operation_id'], $id, $input['invoice_id'], $input['amount'])];
        }, [FinanceConflict::PERIOD_NOT_OPEN]);
    }

    public function applications(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [...$this->oneOf('receipt_id', 'invoice_id'), ...$this->pageRules()]);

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

    public function balances(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, ['invoice_id' => ['sometimes', ...$this->idRules()], ...$this->customerRules(), 'currency' => ['sometimes', ...$this->currencyRules()],
                'status'                                   => ['sometimes', 'required', 'in:open,settled'], ...$this->dateRangeRules(), ...$this->pageRules()]);

            return $this->receivables->invoices($params, (int) ($params['page'] ?? 1));
        });
    }

    public function statement(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [...$this->oneOf('agency_id', 'reservation_id'), 'currency' => $this->currencyRules(), ...$this->dateRangeRules(), ...$this->pageRules()]);

            return $this->receivables->statement($params, (int) ($params['page'] ?? 1));
        });
    }

    public function aging(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [...$this->customerRules(), 'currency' => ['sometimes', ...$this->currencyRules()], ...$this->pageRules()]);

            return $this->receivables->aging($params, (int) ($params['page'] ?? 1));
        });
    }

    /** @return list<string> */
    private function currencyRules(): array
    {
        return ['required', 'string', 'in:'.implode(',', EntryDraft::CURRENCIES)];
    }

    /** @return array<string, list<string>> */
    private function customerRules(): array
    {
        return array_fill_keys(['agency_id', 'reservation_id'], ['sometimes', ...$this->idRules()]);
    }

    /** Exactly one of both ids. @return array<string, list<string>> */
    private function oneOf(string $first, string $second): array
    {
        $id = array_slice($this->idRules(), 1);

        return [$first => ['required_without:'.$second, 'prohibits:'.$second, ...$id], $second => ['required_without:'.$first, ...$id]];
    }
}
