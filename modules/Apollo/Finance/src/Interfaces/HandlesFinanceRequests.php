<?php

declare(strict_types=1);

namespace Apollo\Finance\Interfaces;

use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\FinanceNotFound;
use Apollo\Finance\Application\FinanceOperation;
use Apollo\Finance\Application\OperationLog;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\FinanceText;
use Apollo\Identity\Contracts\AccessDenied;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Validator;
use InvalidArgumentException;
use JsonException;
use stdClass;
use Symfony\Component\HttpFoundation\Response;

trait HandlesFinanceRequests
{
    /** Exactly one of both ids. @return array<string, list<string>> */
    private function oneOf(string $first, string $second): array
    {
        $id = array_slice($this->idRules(), 1);

        return [$first => ['required_without:'.$second, 'prohibits:'.$second, ...$id], $second => ['required_without:'.$first, ...$id]];
    }

    /** @param bool $creates A new record has no revision yet. */
    private function command(Request $request, array $rules, bool $creates = false, int $maxBytes = 4096): array
    {
        return $this->body($request, [
            'operation_id'      => ['required', 'string', 'regex:/^'.FinanceText::UUID.'$/D'],
            'expected_revision' => ['required', 'integer:strict', $creates ? 'in:0' : 'between:1,'.FinanceOperation::MAX_REVISION],
            ...$rules,
        ], $maxBytes);
    }

    private function body(Request $request, array $rules, int $maxBytes): array
    {
        if ($request->query() !== [] || ! $request->isJson() || strlen($request->getContent()) > $maxBytes) {
            throw new InvalidArgumentException('A JSON command is required.');
        }
        $body = json_decode($request->getContent(), false, 16, JSON_THROW_ON_ERROR);
        // No command has object fields, and the validator cannot measure them.
        if (! $body instanceof stdClass || array_filter((array) $body, is_object(...)) !== []) {
            throw new InvalidArgumentException('Invalid command body.');
        }

        return $this->validate((array) $body, $rules);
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

    private function idRules(): array
    {
        return ['required', 'string', 'regex:/^'.FinanceText::UUID.'$/D'];
    }

    private function pageRules(): array
    {
        return ['page' => ['sometimes', 'required', 'string', 'regex:/^[1-9][0-9]{0,3}$/D', 'numeric', 'max:'.OperationLog::MAX_PAGE]];
    }

    private function dateRangeRules(): array
    {
        return array_fill_keys(['from', 'to'], ['sometimes', ...$this->dateRules()]);
    }

    /** Branch and currency of a cash box or a bank. */
    private function treasuryRules(): array
    {
        return ['branch_id' => ['required', 'string', 'regex:/^'.FinanceText::BRANCH.'$/D'], 'currency' => ['required', 'string', 'in:'.implode(',', EntryDraft::CURRENCIES)]];
    }

    private function dateRules(): array
    {
        return ['required', 'string', 'date_format:Y-m-d', 'regex:/^[2-9]/'];
    }

    /** @param list<string> $conflicts Codes that the contract of the operation adds to the common one. */
    private function respond(callable $operation, array $conflicts = []): JsonResponse
    {
        return $this->guard(fn (): JsonResponse => response()->json($operation()), $conflicts);
    }

    /**
     * @template T of Response
     *
     * @param  callable(): T  $operation
     * @param  list<string>  $conflicts
     * @return T|JsonResponse
     */
    private function guard(callable $operation, array $conflicts = []): Response
    {
        try {
            return $operation();
        } catch (AccessDenied) {
            return response()->json(['error' => ['code' => 'access_denied']], 403);
        } catch (FinanceNotFound) {
            return response()->json(['error' => ['code' => 'not_found']], 404);
        } catch (FinanceConflict $conflict) {
            return response()->json(['error' => ['code' => in_array($conflict->errorCode, $conflicts, true) ? $conflict->errorCode : 'conflict']], 409);
        } catch (InvalidArgumentException|JsonException) {
            return response()->json(['error' => ['code' => 'validation_failed']], 422);
        }
    }
}
