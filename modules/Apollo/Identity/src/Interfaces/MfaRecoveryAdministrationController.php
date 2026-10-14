<?php

declare(strict_types=1);

namespace Apollo\Identity\Interfaces;

use Apollo\Identity\Application\MfaRecoveryAdministration;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\MembershipConflict;
use Apollo\Identity\Domain\MfaRecoveryAuthorization;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;
use InvalidArgumentException;

final readonly class MfaRecoveryAdministrationController
{
    public function __construct(private MfaRecoveryAdministration $administration) {}

    public function show(Request $request, string $user): JsonResponse
    {
        if ($request->all() !== []) {
            throw ValidationException::withMessages(['form' => 'Campos no admitidos.']);
        }
        try {
            if (! preg_match('/^[1-9][0-9]{0,9}$/D', $user) || (int) $user > 2147483647) {
                throw new AccessDenied;
            }
            [$actor, $operator, $membership] = $this->context($request);

            return response()->json(['data' => $this->administration->status($actor, $operator, $membership, (int) $user)]);
        } catch (AccessDenied) {
            return response()->json(['error' => ['code' => 'access_denied']], 403);
        }
    }

    public function authorize(Request $request): JsonResponse
    {
        $allowed = ['operation_id', 'user_id', 'expected_revision', 'reason', 'evidence_reference'];
        if ($request->query->all() !== [] || array_diff(array_keys($request->all()), $allowed) !== []) {
            throw ValidationException::withMessages(['form' => 'Campos no admitidos.']);
        }
        foreach (['user_id', 'expected_revision'] as $field) {
            if (! is_int($request->input($field))) {
                throw ValidationException::withMessages([$field => 'Entero requerido.']);
            }
        }
        $input = $request->validate([
            'operation_id'       => ['required', 'string', 'regex:/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D'],
            'user_id'            => ['required', 'integer', 'min:1', 'max:2147483647'],
            'expected_revision'  => ['required', 'integer', 'min:0', 'max:2147483646'],
            'reason'             => ['required', 'string', 'max:2000', 'regex:/^[^\x00]*$/D'],
            'evidence_reference' => ['required', 'string', 'max:200', 'regex:/^[^\x00-\x1f\x7f]+$/D'],
        ]);
        try {
            [$actor, $operator, $membership] = $this->context($request);
            $command = new MfaRecoveryAuthorization($input['operation_id'], $input['user_id'], $input['expected_revision'],
                $input['reason'], $input['evidence_reference']);

            return response()->json(['data' => $this->administration->authorize($actor, $operator, $membership, $command)]);
        } catch (MembershipConflict) {
            return response()->json(['error' => ['code' => 'conflict']], 409);
        } catch (AccessDenied) {
            return response()->json(['error' => ['code' => 'access_denied']], 403);
        } catch (InvalidArgumentException) {
            return response()->json(['error' => ['code' => 'validation_failed']], 422);
        }
    }

    /** @return array{int,string,string} */
    private function context(Request $request): array
    {
        $operator = config('apollo.operator_id');
        $membership = $request->header('X-Apollo-Membership');
        if (! is_string($operator) || ! preg_match('/^[a-z0-9][a-z0-9-]{2,63}$/D', $operator) ||
            ! is_string($membership) || ! preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D', $membership)) {
            throw new AccessDenied;
        }

        return [(int) $request->user('web')->getAuthIdentifier(), $operator, $membership];
    }
}
