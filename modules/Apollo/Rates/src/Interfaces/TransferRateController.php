<?php

declare(strict_types=1);

namespace Apollo\Rates\Interfaces;

use Apollo\Rates\Application\TransferRateCommand;
use Apollo\Rates\Application\TransferRates;
use Apollo\Rates\Contracts\TransferRateSearch;
use Apollo\Rates\Domain\Money;
use Apollo\Rates\Domain\TransferTerms;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use InvalidArgumentException;

final readonly class TransferRateController
{
    use HandlesRateRequests;

    public function __construct(private TransferRates $rates) {}

    public function index(Request $request): JsonResponse
    {
        return $this->respond(function () use ($request): array {
            $rules = array_fill_keys(['origin_id', 'zone_id', 'agency_id'], $this->idRules());
            $params = $this->query($request, $rules + [
                'mode'     => ['sometimes', 'required', Rule::in(TransferTerms::MODES)],
                'active'   => ['sometimes', 'required', 'string', 'in:true,false'],
                'valid_on' => ['sometimes', 'required', 'string', 'date_format:Y-m-d', 'regex:/^(?!0000)/'],
                'page'     => $this->pageRules(),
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
            $params = $this->query($request, [
                'origin_id'  => $this->idRules(required: true),
                'zone_id'    => $this->idRules(required: true),
                'agency_id'  => $this->idRules(),
                'mode'       => ['required', Rule::in(TransferTerms::MODES)],
                'date'       => ['required', 'string', 'date_format:Y-m-d'],
                'passengers' => ['required', 'string', 'regex:/^[1-9][0-9]{0,9}$/D', 'numeric', 'max:2147483647'],
                'direction'  => ['sometimes', 'required', Rule::in(TransferRateSearch::DIRECTIONS)],
            ]);
            $search = new TransferRateSearch($params['origin_id'], $params['zone_id'], $params['date'],
                $params['mode'], (int) $params['passengers'], $params['agency_id'] ?? null,
                $params['direction'] ?? TransferRateSearch::DIRECTION_ARRIVAL);

            return ['data' => $this->rates->options($search)];
        });
    }

    public function change(Request $request, ?string $id = null): JsonResponse
    {
        return $this->respond(function () use ($request, $id): array {
            $input = $this->command($request, [
                'operation_id'            => $this->idRules(required: true),
                'expected_revision'       => ['required', 'integer:strict', $id === null ? 'in:0' : 'between:1,2147483646'],
                'origin_id'               => $this->idRules(required: true),
                'zone_id'                 => $this->idRules(required: true),
                'mode'                    => ['required', Rule::in(TransferTerms::MODES)],
                'vehicle'                 => ['required', 'string', 'max:80'],
                'max_passengers'          => ['required', 'integer:strict', 'between:1,2147483647'],
                'charge_unit'             => ['required', Rule::in(TransferTerms::CHARGE_UNITS)],
                'currency'                => ['required', Rule::in(TransferTerms::CURRENCIES)],
                'amount'                  => ['required', 'string', 'regex:/^'.Money::AMOUNT.'$/D'],
                'starts_on'               => ['required', 'string', 'date_format:Y-m-d'],
                'ends_on'                 => ['nullable', 'string', 'date_format:Y-m-d'],
                'agency_id'               => ['nullable', 'string', 'regex:/^'.TransferTerms::UUID.'$/D'],
                'active'                  => ['required', 'boolean:strict'],
                'applies_both_directions' => ['required', 'boolean:strict'],
                'child_amount'            => $this->ageAmountRules(),
                'infant_amount'           => $this->ageAmountRules(),
            ]);
            // Omitting both keeps the stored amounts. An explicit null clears them.
            $declaresAgeAmounts = array_key_exists('child_amount', $input);
            if ($declaresAgeAmounts !== array_key_exists('infant_amount', $input)) {
                throw new InvalidArgumentException('Child and infant amounts are declared together.');
            }
            $terms = new TransferTerms($input['origin_id'], $input['zone_id'], $input['mode'], $input['vehicle'],
                $input['max_passengers'], $input['charge_unit'], $input['currency'], $input['amount'], $input['starts_on'],
                $input['ends_on'] ?? null, $input['agency_id'] ?? null, $input['active'], $input['applies_both_directions'],
                $input['child_amount'] ?? null, $input['infant_amount'] ?? null);
            $operation = $input['operation_id'];

            return ['data' => $this->rates->apply(new TransferRateCommand($id ?? $operation, $operation, $input['expected_revision'], $terms,
                $declaresAgeAmounts))];
        });
    }
}
