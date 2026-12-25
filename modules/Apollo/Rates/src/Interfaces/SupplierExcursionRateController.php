<?php

declare(strict_types=1);

namespace Apollo\Rates\Interfaces;

use Apollo\Rates\Application\SupplierExcursionRates;
use Apollo\Rates\Application\SupplierRateCommand;
use Apollo\Rates\Domain\ExcursionTerms;
use Apollo\Rates\Domain\SupplierTerms;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

final readonly class SupplierExcursionRateController
{
    use HandlesRateRequests;

    public function __construct(private SupplierExcursionRates $rates) {}

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [
                ...array_fill_keys(['supplier_id', 'excursion_id', 'shift_id'], $this->idRules()),
                'charge_unit' => ['sometimes', 'required', Rule::in(ExcursionTerms::CHARGE_UNITS)],
                'currency'    => ['sometimes', 'required', Rule::in(SupplierTerms::CURRENCIES)],
                ...$this->stateRules(),
            ]);

            return $this->rates->list($params, (int) ($params['page'] ?? 1));
        });
    }

    public function show(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $this->query($request, []);

            return ['data' => $this->rates->find($id)];
        });
    }

    public function history(Request $request, string $id): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $params = $this->query($request, ['page' => $this->pageRules()]);

            return $this->rates->history($id, (int) ($params['page'] ?? 1));
        });
    }

    public function change(Request $request, ?string $id = null): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $input = $this->command($request, [
                ...$this->commandRules($id),
                'supplier_id' => $this->idRules(required: true),
                ...$this->excursionServiceRules(),
                ...$this->priceRules(SupplierTerms::CURRENCIES),
            ]);
            $terms = new SupplierTerms($input['supplier_id'], new ExcursionTerms($input['excursion_id'], $input['shift_id'], null,
                $input['charge_unit'], $input['currency'], $input['amount'], $input['child_amount'], $input['infant_amount'],
                $input['max_passengers'], $input['unit_name'], $input['unit_capacity'], $input['starts_on'], $input['ends_on'], $input['active']));
            $operation = $input['operation_id'];

            return ['data' => $this->rates->apply(new SupplierRateCommand($id ?? $operation, $operation, $input['expected_revision'], $terms))];
        });
    }
}
