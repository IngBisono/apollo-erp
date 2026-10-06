<?php

declare(strict_types=1);

namespace Apollo\Identity\Interfaces;

use Apollo\Identity\Infrastructure\SessionAuthentication;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

final readonly class SessionController
{
    public function __construct(private SessionAuthentication $authentication) {}

    public function show(Request $request): JsonResponse
    {
        $authenticated = $this->authentication->valid($request);
        if (! $authenticated && Auth::guard('web')->check()) {
            $this->authentication->logout($request);
        }

        return response()->json(['data' => ['authenticated' => $authenticated, 'csrf_token' => $request->session()->token()]]);
    }

    public function login(Request $request): JsonResponse
    {
        if (Auth::guard('web')->check()) {
            if ($this->authentication->valid($request)) {
                return response()->json(['error' => ['code' => 'already_authenticated']], 409);
            }
            $this->authentication->logout($request);
        }
        if (array_diff(array_keys($request->all()), ['email', 'password', 'code', 'recovery_code']) !== []) {
            throw ValidationException::withMessages(['form' => 'Campos no admitidos.']);
        }
        $input = $request->validate([
            'email'         => ['required', 'string', 'email', 'max:254'],
            'password'      => ['required', 'string', 'max:1024'],
            'code'          => ['nullable', 'string', 'regex:/^[0-9]{6}$/D', Rule::prohibitedIf($request->filled('recovery_code'))],
            'recovery_code' => ['nullable', 'string', 'max:64', Rule::prohibitedIf($request->filled('code'))],
        ]);
        // Never trust X-Forwarded-For from the upstream wildcard proxy setting.
        $key = 'apollo.login.'.hash_hmac('sha256', strtolower($input['email']).'|'.$request->server('REMOTE_ADDR'), (string) config('app.key'));
        if (RateLimiter::tooManyAttempts($key, 5)) {
            return response()->json(['error' => ['code' => 'too_many_attempts']], 429)->header('Retry-After', (string) RateLimiter::availableIn($key));
        }
        RateLimiter::hit($key, 60);
        $result = $this->authentication->login($input);
        if ($result['status'] !== 'authenticated') {
            return response()->json(['error' => ['code' => $result['status']]], $result['status'] === 'mfa_enrollment_required' ? 409 : 422);
        }
        RateLimiter::clear($key);
        $request->session()->regenerate();
        $this->authentication->stamp($request, $result['mfa_verified']);

        return $this->show($request);
    }

    public function logout(Request $request): JsonResponse
    {
        $this->authentication->logout($request);

        return $this->show($request);
    }

    public function revokeOthers(Request $request): JsonResponse
    {
        $input = $request->validate(['password' => ['required', 'string', 'max:1024']]);
        if (! Hash::check($input['password'], $request->user('web')->getAuthPassword())) {
            throw ValidationException::withMessages(['password' => 'Credenciales incorrectas.']);
        }
        // Laravel rehashes the canonical password; previous session fingerprints no longer match.
        $this->authentication->revokeOthers($request, $input['password']);

        return $this->show($request);
    }
}
