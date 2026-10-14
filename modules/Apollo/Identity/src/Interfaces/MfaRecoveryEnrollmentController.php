<?php

declare(strict_types=1);

namespace Apollo\Identity\Interfaces;

use Apollo\Identity\Domain\EnrollmentRejected;
use Apollo\Identity\Infrastructure\MfaRecoveryEnrollment;
use Apollo\Identity\Infrastructure\SessionAuthentication;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\ValidationException;

final readonly class MfaRecoveryEnrollmentController
{
    public function __construct(private MfaRecoveryEnrollment $enrollment, private SessionAuthentication $authentication) {}

    public function start(Request $request): JsonResponse
    {
        if (Auth::guard('web')->check()) {
            if ($this->authentication->valid($request)) {
                return response()->json(['error' => ['code' => 'already_authenticated']], 409);
            }
            $this->authentication->logout($request);
        }
        $this->allowFields($request, ['email', 'password', 'authorization_token']);
        $input = $request->validate([
            'email'               => ['required', 'string', 'email', 'max:254'], 'password' => ['required', 'string', 'max:1024'],
            'authorization_token' => ['required', 'string', 'regex:/^[a-f0-9]{64}$/D'],
        ]);
        $key = 'apollo.recovery.start.'.hash_hmac('sha256', strtolower($input['email']).'|'.$request->server('REMOTE_ADDR'), (string) config('app.key'));
        if (RateLimiter::tooManyAttempts($key, 5)) {
            return response()->json(['error' => ['code' => 'too_many_attempts']], 429)->header('Retry-After', (string) RateLimiter::availableIn($key));
        }
        RateLimiter::hit($key, 300);
        try {
            $data = $this->enrollment->start($request, $input['email'], $input['password'], $input['authorization_token']);
        } catch (EnrollmentRejected $error) {
            return $this->rejected($error);
        }

        return response()->json(['data' => [...$data, 'authenticated' => false, 'csrf_token' => $request->session()->token()]]);
    }

    public function confirm(Request $request): JsonResponse
    {
        $this->allowFields($request, ['code']);
        $input = $request->validate(['code' => ['required', 'string', 'regex:/^[0-9]{6}$/D']]);
        try {
            $codes = $this->enrollment->confirm($request, $input['code']);
        } catch (EnrollmentRejected $error) {
            return $this->rejected($error);
        }

        return response()->json(['data' => ['authenticated' => true, 'recovery_codes' => $codes, 'csrf_token' => $request->session()->token()]]);
    }

    /** @param list<string> $allowed */
    private function allowFields(Request $request, array $allowed): void
    {
        if ($request->query->all() !== [] || array_diff(array_keys($request->all()), $allowed) !== []) {
            throw ValidationException::withMessages(['form' => 'Campos no admitidos.']);
        }
    }

    private function rejected(EnrollmentRejected $error): JsonResponse
    {
        return response()->json(['error' => ['code' => $error->reason]],
            in_array($error->reason, ['invalid_credentials', 'invalid_code'], true) ? 422 : 409);
    }
}
