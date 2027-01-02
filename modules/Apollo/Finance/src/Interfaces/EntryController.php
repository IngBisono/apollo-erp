<?php

declare(strict_types=1);

namespace Apollo\Finance\Interfaces;

use Apollo\Finance\Application\Entries;
use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Domain\FinanceText;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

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

    public function trialBalance(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [
                'from' => $this->dateRules(),
                'to'   => $this->dateRules(),
            ]);

            return ['data' => $this->entries->trialBalance($params['from'], $params['to'])];
        });
    }

    public function incomeStatement(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [
                'from' => $this->dateRules(),
                'to'   => $this->dateRules(),
            ]);

            return ['data' => $this->entries->incomeStatement($params['from'], $params['to'])];
        });
    }

    public function balanceSheet(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [
                'as_of' => $this->dateRules(),
            ]);

            return ['data' => $this->entries->balanceSheet($params['as_of'])];
        });
    }

    public function cashFlow(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [
                'from'      => $this->dateRules(),
                'to'        => $this->dateRules(),
                'branch_id' => ['sometimes', 'required', 'string', 'regex:/^'.FinanceText::BRANCH.'$/D'],
            ]);

            return ['data' => $this->entries->cashFlow($params['from'], $params['to'], $params['branch_id'] ?? null)];
        });
    }

    public function export(Request $request): Response
    {
        return $this->guard(function () use ($request): Response {
            $input = $this->body($request, [
                'operation_id' => ['required', 'string', 'regex:/^'.FinanceText::UUID.'$/D'],
                'from'         => $this->dateRules(),
                'to'           => $this->dateRules(),
                'journal'      => ['sometimes', 'required', 'string', 'regex:/^'.FinanceText::ROLE.'$/D'],
            ], 4096);
            $export = $this->entries->export($input['operation_id'], $input);

            return response()->stream(static function () use ($export): void {
                $export['stream'](static function (string $chunk): void {
                    echo $chunk;
                });
            }, 200, [
                'Content-Type'        => 'text/csv; charset=UTF-8',
                'Content-Disposition' => 'attachment; filename="'.$export['filename'].'"',
                'Content-Length'      => (string) $export['size'],
            ]);
        }, [FinanceConflict::EXPORT_TOO_LARGE]);
    }
}
