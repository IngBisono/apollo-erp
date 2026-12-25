<?php

declare(strict_types=1);

namespace Apollo\Finance\Interfaces;

use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\Receipts;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\FinanceText;
use Apollo\Finance\Domain\ReceiptDraft;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final readonly class ReceiptController
{
    use HandlesFinanceRequests;

    public function __construct(private Receipts $receipts) {}

    public function register(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $input = $this->command($request, [
                'agency_id'      => ['required_without:reservation_id', 'prohibits:reservation_id', ...array_slice($this->idRules(), 1)],
                'reservation_id' => ['required_without:agency_id', ...array_slice($this->idRules(), 1)],
                'branch_id'      => ['required', ...$this->boxRules()['branch_id']], 'method' => ['required', ...$this->boxRules()['method']], 'currency' => ['required', ...$this->boxRules()['currency']],
                'amount'         => ['required', 'string', 'max:20'], 'receipt_date' => $this->dateRules(), 'reference' => ['sometimes', 'required', 'string', 'max:120'],
            ], creates: true);

            return ['data' => $this->receipts->register($input['operation_id'], new ReceiptDraft($input['agency_id'] ?? null, $input['reservation_id'] ?? null, $input['branch_id'],
                $input['method'], $input['currency'], $input['amount'], BusinessDate::on($input['receipt_date']), $input['reference'] ?? null))];
        }, [FinanceConflict::RATE_MISSING, FinanceConflict::PERIOD_NOT_OPEN, FinanceConflict::CASH_DAY_CLOSED]);
    }

    public function branches(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $this->query($request, []);

            return ['data' => $this->receipts->branches()];
        });
    }

    public function directSale(Request $request): JsonResponse
    {
        return $this->respond(fn (): array => ['data' => $this->receipts->directSale($this->query($request, ['code' => ['required', 'string', 'regex:/^R-[0-9]{6,14}$/D']])['code'])]);
    }

    public function requestReversal(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $input = $this->command($request, ['reason' => ['required', 'string', 'max:500']]);

            return ['data' => $this->receipts->requestReversal($input['operation_id'], $id, $input['expected_revision'], $input['reason'])];
        });
    }

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $optional = static fn (array $rules): array => ['sometimes', 'required', ...$rules];
            $params = $this->query($request, [
                'agency_id' => ['sometimes', ...$this->idRules()], 'reservation_id' => ['sometimes', ...$this->idRules()], ...array_map($optional, $this->boxRules()),
                'status'    => ['sometimes', 'required', 'in:registered,reversed'], 'unapplied' => ['sometimes', 'required', 'in:true,false'], ...$this->dateRangeRules(), ...$this->pageRules(),
            ]);

            return $this->receipts->list($params, (int) ($params['page'] ?? 1));
        });
    }

    public function show(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $this->query($request, []);

            return ['data' => $this->receipts->find($id)];
        });
    }

    /** @return array<string, list<string>> */
    private function boxRules(): array
    {
        return ['branch_id' => ['string', 'regex:/^'.FinanceText::BRANCH.'$/D'], 'method' => ['string', 'in:'.implode(',', ReceiptDraft::METHODS)],
            'currency'      => ['string', 'in:'.implode(',', EntryDraft::CURRENCIES)]];
    }
}
