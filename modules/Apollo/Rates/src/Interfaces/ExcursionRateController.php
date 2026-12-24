<?php

declare(strict_types=1);

namespace Apollo\Rates\Interfaces;

use Apollo\Rates\Application\ExcursionRateCommand;
use Apollo\Rates\Application\ExcursionRates;
use Apollo\Rates\Contracts\ExcursionRateQuote;
use Apollo\Rates\Contracts\ExcursionRateSearch;
use Apollo\Rates\Domain\ExcursionTerms;
use Apollo\Rates\Domain\Money;
use Apollo\Rates\Domain\TransferTerms;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

final readonly class ExcursionRateController
{
    use HandlesRateRequests;

    public function __construct(private ExcursionRates $rates) {}

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $params = $this->query($request, array_fill_keys(['excursion_id', 'shift_id', 'agency_id'], $this->idRules()) + [
                'charge_unit' => ['sometimes', 'required', Rule::in(ExcursionTerms::CHARGE_UNITS)],
                'currency'    => ['sometimes', 'required', Rule::in(TransferTerms::CURRENCIES)],
                'active'      => ['sometimes', 'required', 'string', 'in:true,false'],
                'valid_on'    => ['sometimes', 'required', 'string', 'date_format:Y-m-d', 'regex:/^(?!0000)/'],
                'page'        => $this->pageRules(),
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

    public function options(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $count = ['required', 'string', 'regex:/^(?:0|[1-9][0-9]{0,2})$/D'];
            $params = $this->query($request, [
                'excursion_id' => $this->idRules(required: true),
                'shift_id'     => $this->idRules(required: true),
                'agency_id'    => $this->idRules(),
                'date'         => ['required', 'string', 'date_format:Y-m-d'],
                'adults'       => $count,
                'children'     => $count,
                'infants'      => $count,
                'units'        => ['sometimes', 'required', 'string', 'regex:/^[1-9][0-9]{0,3}$/D', 'integer', 'max:'.ExcursionRateQuote::MAX_UNITS],
            ]);

            return ['data' => $this->rates->options(new ExcursionRateSearch($params['excursion_id'], $params['shift_id'], $params['date'],
                (int) $params['adults'], (int) $params['children'], (int) $params['infants'], $params['agency_id'] ?? null,
                isset($params['units']) ? (int) $params['units'] : null))];
        });
    }

    public function change(Request $request, ?string $id = null): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $optionalId = ['present', 'nullable', 'string', 'regex:/^'.TransferTerms::UUID.'$/D'];
            $ageAmount = ['present', 'nullable', 'string', 'regex:/^'.Money::AMOUNT_OR_FREE.'$/D'];
            $capacity = ['present', 'nullable', 'integer:strict', 'between:1,'.ExcursionTerms::MAX_PASSENGERS];
            // Every field is explicit, so an omission cannot erase a price by accident.
            $input = $this->command($request, [
                'operation_id'      => $this->idRules(required: true),
                'expected_revision' => ['required', 'integer:strict', $id === null ? 'in:0' : 'between:1,2147483646'],
                'excursion_id'      => $this->idRules(required: true),
                'shift_id'          => $optionalId,
                'agency_id'         => $optionalId,
                'charge_unit'       => ['required', Rule::in(ExcursionTerms::CHARGE_UNITS)],
                'currency'          => ['required', Rule::in(TransferTerms::CURRENCIES)],
                'amount'            => ['required', 'string', 'regex:/^'.Money::AMOUNT.'$/D'],
                'child_amount'      => $ageAmount,
                'infant_amount'     => $ageAmount,
                'max_passengers'    => $capacity,
                'unit_name'         => ['present', 'nullable', 'string', 'max:80'],
                'unit_capacity'     => $capacity,
                'starts_on'         => ['required', 'string', 'date_format:Y-m-d'],
                'ends_on'           => ['present', 'nullable', 'string', 'date_format:Y-m-d'],
                'active'            => ['required', 'boolean:strict'],
            ]);
            $terms = new ExcursionTerms($input['excursion_id'], $input['shift_id'], $input['agency_id'], $input['charge_unit'],
                $input['currency'], $input['amount'], $input['child_amount'], $input['infant_amount'], $input['max_passengers'],
                $input['unit_name'], $input['unit_capacity'], $input['starts_on'], $input['ends_on'], $input['active']);
            $operation = $input['operation_id'];

            return ['data' => $this->rates->apply(new ExcursionRateCommand($id ?? $operation, $operation, $input['expected_revision'], $terms))];
        });
    }
}
