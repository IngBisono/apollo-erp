<?php

declare(strict_types=1);

namespace Apollo\Rates\Interfaces;

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Rates\Application\RateConflict;
use Apollo\Rates\Application\RateNotFound;
use Apollo\Rates\Application\RateStore;
use Apollo\Rates\Domain\Money;
use Apollo\Rates\Domain\TransferTerms;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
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
        if (! $body instanceof stdClass) {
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
