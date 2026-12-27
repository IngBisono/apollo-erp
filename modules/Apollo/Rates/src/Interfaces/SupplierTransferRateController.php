<?php

declare(strict_types=1);

namespace Apollo\Rates\Interfaces;

use Apollo\Rates\Application\SupplierRateCommand;
use Apollo\Rates\Application\SupplierTransferRates;
use Apollo\Rates\Domain\SupplierTerms;
use Apollo\Rates\Domain\TransferTerms;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

final readonly class SupplierTransferRateController
{
    use HandlesRateRequests;

    public function __construct(private SupplierTransferRates $rates) {}

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, [
                ...array_fill_keys(['supplier_id', 'origin_id', 'zone_id'], $this->idRules()),
                'mode' => ['sometimes', 'required', Rule::in(TransferTerms::MODES)],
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
            // Every field is explicit, so an omission cannot erase a price by accident.
            $input = $this->command($request, [
                ...$this->commandRules($id),
                'supplier_id'             => $this->idRules(required: true),
                'origin_id'               => $this->idRules(required: true),
                'zone_id'                 => $this->idRules(required: true),
                'mode'                    => ['required', Rule::in(TransferTerms::MODES)],
                'vehicle'                 => ['required', 'string', 'max:80'],
                'max_passengers'          => ['required', 'integer:strict', 'between:1,2147483647'],
                'charge_unit'             => ['required', Rule::in(TransferTerms::CHARGE_UNITS)],
                'applies_both_directions' => ['required', 'boolean:strict'],
                ...$this->priceRules(SupplierTerms::CURRENCIES),
            ]);
            $terms = new SupplierTerms($input['supplier_id'], new TransferTerms($input['origin_id'], $input['zone_id'], $input['mode'],
                $input['vehicle'], $input['max_passengers'], $input['charge_unit'], $input['currency'], $input['amount'], $input['starts_on'],
                $input['ends_on'], null, $input['active'], $input['applies_both_directions'], $input['child_amount'], $input['infant_amount']));
            $operation = $input['operation_id'];

            return ['data' => $this->rates->apply(new SupplierRateCommand($id ?? $operation, $operation, $input['expected_revision'], $terms))];
        });
    }
}
