<?php

declare(strict_types=1);

namespace Apollo\Identity\Interfaces;

use Apollo\Identity\Domain\EnrollmentRejected;
use Apollo\Identity\Infrastructure\MfaEnrollment;
use Apollo\Identity\Infrastructure\SessionAuthentication;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\ValidationException;

final readonly class MfaEnrollmentController
{
    public function __construct(private MfaEnrollment $enrollment, private SessionAuthentication $authentication) {}

    public function start(Request $request): JsonResponse
    {
        if (Auth::guard('web')->check()) {
            if ($this->authentication->valid($request)) {
                return response()->json(['error' => ['code' => 'already_authenticated']], 409);
            }
            $this->authentication->logout($request);
        }
        $this->allowFields($request, ['email', 'password']);
        $input = $request->validate([
            'email' => ['required', 'string', 'email', 'max:254'], 'password' => ['required', 'string', 'max:1024'],
        ]);
        $key = 'apollo.enrollment.start.'.hash_hmac('sha256', strtolower($input['email']).'|'.$request->server('REMOTE_ADDR'), (string) config('app.key'));
        if (RateLimiter::tooManyAttempts($key, 5)) {
            return response()->json(['error' => ['code' => 'too_many_attempts']], 429)->header('Retry-After', (string) RateLimiter::availableIn($key));
        }
        RateLimiter::hit($key, 300);
        try {
            $data = $this->enrollment->start($request, $input['email'], $input['password']);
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
            $recovery = $this->enrollment->confirm($request, $input['code']);
        } catch (EnrollmentRejected $error) {
            return $this->rejected($error);
        }

        return response()->json(['data' => ['authenticated' => true, 'recovery_codes' => $recovery, 'csrf_token' => $request->session()->token()]]);
    }

    /** @param list<string> $allowed */
    private function allowFields(Request $request, array $allowed): void
    {
        if (array_diff(array_keys($request->all()), $allowed) !== []) {
            throw ValidationException::withMessages(['form' => 'Campos no admitidos.']);
        }
    }

    private function rejected(EnrollmentRejected $error): JsonResponse
    {
        $status = match ($error->reason) {
            'invalid_credentials', 'invalid_code' => 422,
            'too_many_attempts'                   => 429,
            default                               => 409,
        };
        $response = response()->json(['error' => ['code' => $error->reason]], $status);

        return $status === 429 ? $response->header('Retry-After', '300') : $response;
    }
}
