<?php

declare(strict_types=1);

namespace Apollo\Finance\Interfaces;

use Apollo\Finance\Application\Expenses;
use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\ExpenseDraft;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final readonly class ExpenseController
{
    use HandlesFinanceRequests;

    public function __construct(private Expenses $expenses) {}

    public function register(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $input = $this->command($request, [
                ...$this->treasuryRules(),
                'method'            => ['required', 'string', 'in:'.implode(',', ExpenseDraft::METHODS)],
                'amount'            => ['required', 'string', 'max:20'],
                'expense_date'      => $this->dateRules(),
                'category'          => ['required', 'string', 'in:'.implode(',', ExpenseDraft::CATEGORIES)],
                'description'       => ['sometimes', 'required', 'string', 'max:200'],
                'recipient'         => ['required', 'string', 'max:120'],
                'reservation_id'    => ['sometimes', ...$this->idRules()],
                'merchant'          => ['sometimes', 'required', 'string', 'max:120'],
                'receipt_number'    => ['sometimes', 'required', 'string', 'max:60'],
                'no_receipt_reason' => ['sometimes', 'required', 'string', 'max:500'],
            ], creates: true);

            return ['data' => $this->expenses->register($input['operation_id'], new ExpenseDraft(
                $input['branch_id'],
                $input['method'],
                $input['currency'],
                $input['amount'],
                BusinessDate::on($input['expense_date']),
                $input['category'],
                $input['description'] ?? null,
                $input['recipient'],
                $input['reservation_id'] ?? null,
                $input['merchant'] ?? null,
                $input['receipt_number'] ?? null,
                $input['no_receipt_reason'] ?? null,
            ))];
        }, [
            FinanceConflict::RATE_MISSING,
            FinanceConflict::PERIOD_NOT_OPEN,
            FinanceConflict::CASH_DAY_CLOSED,
            FinanceConflict::CASH_INSUFFICIENT,
            FinanceConflict::EXPENSE_RECEIPT_REPEATED,
        ]);
    }

    public function reservation(Request $request): JsonResponse
    {
        return $this->respond(fn (): array => ['data' => $this->expenses->reservation(
            $this->query($request, ['code' => ['required', 'string', 'regex:/^R-[0-9]{6,14}$/D']])['code'],
        )]);
    }

    public function requestVoid(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $input = $this->command($request, ['reason' => ['required', 'string', 'max:500']]);

            return ['data' => $this->expenses->requestVoid($input['operation_id'], $id, $input['expected_revision'], $input['reason'])];
        });
    }

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [
                ...array_map(static fn (array $rules): array => ['sometimes', ...$rules], $this->treasuryRules()),
                'method'          => ['sometimes', 'required', 'in:'.implode(',', ExpenseDraft::METHODS)],
                'category'        => ['sometimes', 'required', 'in:'.implode(',', ExpenseDraft::CATEGORIES)],
                'without_receipt' => ['sometimes', 'required', 'in:true,false'],
                'status'          => ['sometimes', 'required', 'in:registered,voided'],
                ...$this->dateRangeRules(),
                ...$this->pageRules(),
            ]);

            return $this->expenses->list($params, (int) ($params['page'] ?? 1));
        });
    }

    public function show(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $this->query($request, []);

            return ['data' => $this->expenses->find($id)];
        });
    }
}
