<?php

declare(strict_types=1);

namespace Apollo\Operations\Interfaces;

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Operations\Application\OperationConflict;
use Apollo\Operations\Application\OperationNotFound;
use Apollo\Operations\Application\Operations;
use Apollo\Operations\Domain\OperationText;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\ValidationException;
use InvalidArgumentException;
use JsonException;

/** Strict request reading and error mapping shared by the Operations controllers. */
trait HandlesOperationRequests
{
    private const MAX_BODY_BYTES = 65536;

    private const UUID_RULE = 'regex:/^'.OperationText::UUID.'$/D';

    private const SINGLE_LINE = 'regex:/^[^\x00-\x1f\x7f-\x9f]+$/uD';

    private const NONBLANK = 'regex:/[^\s\p{Z}\p{M}]/u';

    /** @return array<string, mixed> */
    private function jsonBody(Request $request): array
    {
        $raw = $request->getContent();
        if ($raw === '' || strlen($raw) > self::MAX_BODY_BYTES) {
            throw new InvalidArgumentException('Request body is empty or oversized.');
        }
        $decoded = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
        if (! is_array($decoded) || array_is_list($decoded)) {
            throw new InvalidArgumentException('Request body must be a JSON object.');
        }

        return $decoded;
    }

    /** @param array<string, mixed> $rules @return array<string, mixed> */
    private function query(Request $request, array $rules): array
    {
        if ($request->getContent() !== '') {
            throw new InvalidArgumentException('A read request cannot contain a body.');
        }

        return $this->validate($request->query(), $rules);
    }

    /** @param array<string, mixed> $input @param array<string, mixed> $rules @return array<string, mixed> */
    private function validate(array $input, array $rules): array
    {
        $topLevel = array_filter($rules, static fn ($_, string $key): bool => ! str_contains($key, '.'), ARRAY_FILTER_USE_BOTH);
        if (array_diff_key($input, $topLevel) !== []) {
            throw new InvalidArgumentException('Unknown fields.');
        }

        return Validator::make($input, $rules)->validate();
    }

    /** @return list<string> */
    private function pageRules(): array
    {
        return ['sometimes', 'required', 'string', 'regex:/^[1-9][0-9]{0,3}$/D', 'numeric', 'max:'.Operations::MAX_PAGE];
    }

    /** @return list<string> */
    private function idRules(bool $required = false): array
    {
        return $required
            ? ['required', 'string', self::UUID_RULE]
            : ['sometimes', 'required', 'string', self::UUID_RULE];
    }

    private function respond(callable $operation): JsonResponse
    {
        try {
            return response()->json($operation());
        } catch (AccessDenied) {
            return response()->json(['error' => ['code' => 'access_denied']], 403);
        } catch (OperationNotFound) {
            return response()->json(['error' => ['code' => 'not_found']], 404);
        } catch (OperationConflict $conflict) {
            return response()->json(['error' => ['code' => $conflict->errorCode]], 409);
        } catch (InvalidArgumentException|JsonException|ValidationException) {
            return response()->json(['error' => ['code' => 'validation_failed']], 422);
        }
    }
}
