<?php

declare(strict_types=1);

namespace Apollo\Reservations\Interfaces;

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Reservations\Application\ReservationConflict;
use Apollo\Reservations\Application\ReservationFieldInvalid;
use Apollo\Reservations\Application\ReservationNotFound;
use Apollo\Reservations\Application\Reservations;
use Apollo\Reservations\Domain\ReservationText;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\ValidationException;
use InvalidArgumentException;
use JsonException;
use stdClass;
use Symfony\Component\HttpFoundation\Response;

/** Strict request reading and error mapping shared by the Reservations controllers. */
trait HandlesReservationRequests
{
    private const MAX_BODY_BYTES = 131072;

    private const UUID_RULE = 'regex:/^'.ReservationText::UUID.'$/D';

    /** @return array<string, mixed> */
    private function jsonBody(Request $request, int $maxBytes = self::MAX_BODY_BYTES): array
    {
        if ($request->query() !== [] || ! $request->isJson() || strlen($request->getContent()) > $maxBytes) {
            throw new InvalidArgumentException('A JSON command is required.');
        }
        $body = json_decode($request->getContent(), false, 16, JSON_THROW_ON_ERROR);
        if (! $body instanceof stdClass) {
            throw new InvalidArgumentException('Invalid command body.');
        }

        return (array) $body;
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
        // Only explicit nested-object fields (`['required']`) may arrive as stdClass; scalar/list-item objects break Validator rules.
        foreach ($input as $key => $value) {
            if (is_object($value) && ($rules[$key] ?? null) !== ['required']) {
                throw new InvalidArgumentException('Invalid command field.');
            }
            if (is_array($value) && isset($rules[$key.'.*']) && array_filter($value, is_object(...)) !== []) {
                throw new InvalidArgumentException('Invalid command field.');
            }
        }

        return Validator::make($input, $rules)->validate();
    }

    /** @return list<string> */
    private function pageRules(): array
    {
        return ['sometimes', 'required', 'string', 'regex:/^[1-9][0-9]{0,3}$/D', 'numeric', 'max:'.Reservations::MAX_PAGE];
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
        return $this->guard(fn (): JsonResponse => response()->json($operation()));
    }

    /**
     * @template T of Response
     *
     * @param  callable(): T  $operation
     * @return T|JsonResponse
     */
    private function guard(callable $operation): Response
    {
        try {
            return $operation();
        } catch (AccessDenied) {
            return response()->json(['error' => ['code' => 'access_denied']], 403);
        } catch (ReservationNotFound) {
            return response()->json(['error' => ['code' => 'not_found']], 404);
        } catch (ReservationConflict $conflict) {
            return response()->json(['error' => ['code' => $conflict->errorCode]], 409);
        } catch (ReservationFieldInvalid $invalid) {
            return response()->json(['error' => ['code' => 'validation_failed', 'field' => $invalid->field]], 422);
        } catch (InvalidArgumentException|JsonException|ValidationException) {
            return response()->json(['error' => ['code' => 'validation_failed']], 422);
        }
    }
}
