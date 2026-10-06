<?php

declare(strict_types=1);

namespace Apollo\Identity\Interfaces;

use Apollo\Identity\Infrastructure\PasswordRecovery;
use Apollo\Identity\Infrastructure\SessionAuthentication;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\Rules\Password;
use Illuminate\Validation\ValidationException;

final readonly class PasswordRecoveryController
{
    public function __construct(private PasswordRecovery $recovery, private SessionAuthentication $authentication) {}

    public function request(Request $request): JsonResponse
    {
        $this->fields($request, ['email']);
        $input = $request->validate(['email' => ['required', 'string', 'email', 'max:254']]);
        if ($response = $this->limited($request, $input['email'], 'request')) {
            return $response;
        }
        $this->recovery->request($input['email']);

        return response()->json(['data' => ['status' => 'reset_link_requested']], 202);
    }

    public function reset(Request $request): JsonResponse
    {
        $this->fields($request, ['email', 'token', 'password', 'password_confirmation']);
        $input = $request->validate([
            'email'    => ['required', 'string', 'email', 'max:254'],
            'token'    => ['required', 'string', 'regex:/^[a-f0-9]{64}$/D'],
            'password' => ['required', 'string', 'confirmed', Password::min(12),
                function (string $attribute, mixed $value, \Closure $fail): void {
                    // Bcrypt's byte limit, not a Unicode character limit; never truncate.
                    if (is_string($value) && (strlen($value) > 72 || str_contains($value, "\0"))) {
                        $fail('La contraseña no puede superar 72 bytes ni contener caracteres nulos.');
                    }
                }],
            'password_confirmation' => ['required', 'string'],
        ]);
        if ($response = $this->limited($request, $input['email'], 'reset')) {
            return $response;
        }
        if (! $this->recovery->reset($input)) {
            return response()->json(['error' => ['code' => 'reset_invalid']], 422);
        }
        $this->authentication->logout($request);

        return response()->json(['data' => ['status' => 'password_reset', 'csrf_token' => $request->session()->token()]]);
    }

    /** @param list<string> $allowed */
    private function fields(Request $request, array $allowed): void
    {
        if (array_diff(array_keys($request->all()), $allowed) !== []) {
            throw ValidationException::withMessages(['form' => 'Campos no admitidos.']);
        }
    }

    private function limited(Request $request, string $email, string $action): ?JsonResponse
    {
        $key = 'apollo.password.'.$action.'.'.hash_hmac('sha256', strtolower($email).'|'.$request->server('REMOTE_ADDR'), (string) config('app.key'));
        if (RateLimiter::tooManyAttempts($key, 5)) {
            return response()->json(['error' => ['code' => 'too_many_attempts']], 429)
                ->header('Retry-After', (string) RateLimiter::availableIn($key));
        }
        RateLimiter::hit($key, 300);

        return null;
    }
}
