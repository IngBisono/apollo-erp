<?php

declare(strict_types=1);

namespace Apollo\Finance\Interfaces;

use Apollo\Finance\Application\BankReconciliations;
use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Domain\BankStatement;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\TreasuryBox;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final readonly class BankReconciliationController
{
    use HandlesFinanceRequests;

    public function __construct(private BankReconciliations $reconciliations) {}

    public function open(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $input = $this->command($request, [...$this->treasuryRules(), 'statement_date' => $this->dateRules(), 'statement_balance' => ['required', 'string', 'max:20']], creates: true);

            return ['data' => $this->reconciliations->open($input['operation_id'], new TreasuryBox($input['branch_id'], 'bank', $input['currency']),
                new BankStatement(BusinessDate::on($input['statement_date']), $input['statement_balance']))];
        });
    }

    public function revise(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $input = $this->command($request, [
                'statement_date'   => ['sometimes', ...$this->dateRules()], 'statement_balance' => ['sometimes', 'required', 'string', 'max:20'], 'items' => ['sometimes', 'list'],
                'mark_entry_ids'   => ['sometimes', 'required', 'list', 'max:100'], 'mark_entry_ids.*' => $this->idRules(),
                'unmark_entry_ids' => ['sometimes', 'required', 'list', 'max:100'], 'unmark_entry_ids.*' => $this->idRules(),
            ], maxBytes: 32768);
            $changes = array_intersect_key($input, ['statement_date' => true, 'statement_balance' => true, 'items' => true]);
            if (isset($changes['items'])) {
                $changes['items'] = BankStatement::items($changes['items']);
            }

            return ['data' => $this->reconciliations->revise($input['operation_id'], $id, $input['expected_revision'], $changes, $input['mark_entry_ids'] ?? [], $input['unmark_entry_ids'] ?? [])];
        });
    }

    public function close(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $input = $this->command($request, []);

            return ['data' => $this->reconciliations->close($input['operation_id'], $id, $input['expected_revision'])];
        }, [FinanceConflict::NOT_RECONCILED]);
    }

    public function discard(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $input = $this->command($request, []);

            return ['data' => $this->reconciliations->discard($input['operation_id'], $id, $input['expected_revision'])];
        });
    }

    public function requestReopening(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $input = $this->command($request, ['reason' => ['required', 'string', 'max:500']]);

            return ['data' => $this->reconciliations->requestReopening($input['operation_id'], $id, $input['expected_revision'], $input['reason'])];
        });
    }

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [...array_map(static fn (array $rules): array => ['sometimes', ...$rules], $this->treasuryRules()),
                'status' => ['sometimes', 'required', 'in:open,closed,discarded'], ...$this->dateRangeRules(), ...$this->pageRules()]);

            return $this->reconciliations->list($params, (int) ($params['page'] ?? 1));
        });
    }

    public function show(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $this->query($request, []);

            return ['data' => $this->reconciliations->find($id)];
        });
    }

    public function movements(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $params = $this->query($request, ['state' => ['required', 'string', 'in:marked,in_transit'], ...$this->pageRules()]);

            return $this->reconciliations->movements($id, $params['state'], (int) ($params['page'] ?? 1));
        });
    }
}
