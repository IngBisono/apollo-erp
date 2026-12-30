<?php

declare(strict_types=1);

namespace Apollo\Rates\Interfaces;

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Rates\Application\RateConflict;
use Apollo\Rates\Application\RateNotFound;
use Apollo\Rates\Application\RateStore;
use Apollo\Rates\Domain\ExcursionTerms;
use Apollo\Rates\Domain\Money;
use Apollo\Rates\Domain\TransferTerms;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use InvalidArgumentException;
use JsonException;
use stdClass;

trait HandlesRateRequests
{
    private function command(Request $request, array $rules): array
    {
        if ($request->query() !== [] || ! $request->isJson() || strlen($request->getContent()) > 4096) {
            throw new InvalidArgumentException('A JSON command is required.');
        }
        $body = json_decode($request->getContent(), false, 16, JSON_THROW_ON_ERROR);
        // No rate command has object fields, and Laravel Validator cannot measure stdClass values.
        if (! $body instanceof stdClass || array_filter((array) $body, is_object(...)) !== []) {
            throw new InvalidArgumentException('Invalid command body.');
        }

        return $this->validate((array) $body, $rules);
    }

    private function ageAmountRules(): array
    {
        return ['sometimes', 'nullable', 'string', 'regex:/^'.Money::AMOUNT_OR_FREE.'$/D'];
    }

    private function query(Request $request, array $rules): array
    {
        if ($request->getContent() !== '') {
            throw new InvalidArgumentException('A read request cannot contain a body.');
        }

        return $this->validate($request->query(), $rules);
    }

    private function validate(array $input, array $rules): array
    {
        if (array_diff_key($input, $rules) !== []) {
            throw new InvalidArgumentException('Unknown fields.');
        }

        return Validator::make($input, $rules)->validate();
    }

    private function commandRules(?string $id): array
    {
        return [
            'operation_id'      => $this->idRules(required: true),
            'expected_revision' => ['required', 'integer:strict', $id === null ? 'in:0' : 'between:1,2147483646'],
        ];
    }

    private function excursionServiceRules(): array
    {
        $capacity = ['present', 'nullable', 'integer:strict', 'between:1,'.ExcursionTerms::MAX_PASSENGERS];

        return [
            'excursion_id'   => $this->idRules(required: true),
            'shift_id'       => ['present', 'nullable', 'string', 'regex:/^'.TransferTerms::UUID.'$/D'],
            'charge_unit'    => ['required', Rule::in(ExcursionTerms::CHARGE_UNITS)],
            'max_passengers' => $capacity,
            'unit_name'      => ['present', 'nullable', 'string', 'max:80'],
            'unit_capacity'  => $capacity,
        ];
    }

    /**
     * Prices and validity where every field is explicit.
     *
     * @param  list<string>  $currencies
     */
    private function priceRules(array $currencies): array
    {
        $ageAmount = ['present', 'nullable', 'string', 'regex:/^'.Money::AMOUNT_OR_FREE.'$/D'];

        return [
            'currency'      => ['required', Rule::in($currencies)],
            'amount'        => ['required', 'string', 'regex:/^'.Money::AMOUNT.'$/D'],
            'child_amount'  => $ageAmount,
            'infant_amount' => $ageAmount,
            'starts_on'     => ['required', 'string', 'date_format:Y-m-d'],
            'ends_on'       => ['present', 'nullable', 'string', 'date_format:Y-m-d'],
            'active'        => ['required', 'boolean:strict'],
        ];
    }

    private function stateRules(): array
    {
        return [
            'active'   => ['sometimes', 'required', 'string', 'in:true,false'],
            'valid_on' => ['sometimes', 'required', 'string', 'date_format:Y-m-d', 'regex:/^(?!0000)/'],
            'page'     => $this->pageRules(),
        ];
    }

    private function pageRules(): array
    {
        return ['sometimes', 'required', 'string', 'regex:/^[1-9][0-9]{0,3}$/D', 'numeric', 'max:'.RateStore::MAX_PAGE];
    }

    private function idRules(bool $required = false): array
    {
        return $required ? ['required', 'string', 'regex:/^'.TransferTerms::UUID.'$/D']
            : ['sometimes', 'required', 'string', 'regex:/^'.TransferTerms::UUID.'$/D'];
    }

    private function respond(callable $operation): JsonResponse
    {
        try {
            return response()->json($operation());
        } catch (AccessDenied) {
            return response()->json(['error' => ['code' => 'access_denied']], 403);
        } catch (RateNotFound) {
            return response()->json(['error' => ['code' => 'not_found']], 404);
        } catch (RateConflict $conflict) {
            $error = $conflict->existingId === null ? ['code' => 'conflict']
                : ['code' => 'rate_overlap', 'existing_id' => $conflict->existingId];

            return response()->json(['error' => $error], 409);
        } catch (InvalidArgumentException|JsonException) {
            return response()->json(['error' => ['code' => 'validation_failed']], 422);
        }
    }
}
