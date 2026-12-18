<?php

declare(strict_types=1);

namespace Apollo\Rates\Interfaces;

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Rates\Application\RateConflict;
use Apollo\Rates\Application\RateNotFound;
use Apollo\Rates\Application\TransferRateCommand;
use Apollo\Rates\Application\TransferRates;
use Apollo\Rates\Contracts\TransferRateSearch;
use Apollo\Rates\Domain\TransferTerms;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use InvalidArgumentException;
use JsonException;
use stdClass;

final readonly class TransferRateController
{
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
            if ($request->query() !== [] || ! $request->isJson() || strlen($request->getContent()) > 4096) {
                throw new InvalidArgumentException('A JSON command is required.');
            }
            $body = json_decode($request->getContent(), false, 16, JSON_THROW_ON_ERROR);
            if (! $body instanceof stdClass) {
                throw new InvalidArgumentException('Invalid command body.');
            }
            $input = $this->validate((array) $body, [
                'operation_id'            => $this->idRules(required: true),
                'expected_revision'       => ['required', 'integer:strict', $id === null ? 'in:0' : 'between:1,2147483646'],
                'origin_id'               => $this->idRules(required: true),
                'zone_id'                 => $this->idRules(required: true),
                'mode'                    => ['required', Rule::in(TransferTerms::MODES)],
                'vehicle'                 => ['required', 'string', 'max:80'],
                'max_passengers'          => ['required', 'integer:strict', 'between:1,2147483647'],
                'charge_unit'             => ['required', Rule::in(TransferTerms::CHARGE_UNITS)],
                'currency'                => ['required', Rule::in(TransferTerms::CURRENCIES)],
                'amount'                  => ['required', 'string', 'regex:/^'.TransferTerms::AMOUNT.'$/D'],
                'starts_on'               => ['required', 'string', 'date_format:Y-m-d'],
                'ends_on'                 => ['nullable', 'string', 'date_format:Y-m-d'],
                'agency_id'               => ['nullable', 'string', 'regex:/^'.TransferTerms::UUID.'$/D'],
                'active'                  => ['required', 'boolean:strict'],
                'applies_both_directions' => ['required', 'boolean:strict'],
            ]);
            $terms = new TransferTerms($input['origin_id'], $input['zone_id'], $input['mode'], $input['vehicle'],
                $input['max_passengers'], $input['charge_unit'], $input['currency'], $input['amount'], $input['starts_on'],
                $input['ends_on'] ?? null, $input['agency_id'] ?? null, $input['active'], $input['applies_both_directions']);
            $operation = $input['operation_id'];

            return ['data' => $this->rates->apply(new TransferRateCommand($id ?? $operation, $operation, $input['expected_revision'], $terms))];
        });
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

    private function pageRules(): array
    {
        return ['sometimes', 'required', 'string', 'regex:/^[1-9][0-9]{0,3}$/D', 'numeric', 'max:'.TransferRates::MAX_PAGE];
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
