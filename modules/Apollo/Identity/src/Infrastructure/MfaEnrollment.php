<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Apollo\Identity\Domain\EnrollmentRejected;
use Filament\Auth\MultiFactor\App\AppAuthentication;
use Illuminate\Contracts\Cache\LockProvider;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use RuntimeException;
use SensitiveParameter;
use Webkul\Security\Models\User;

final readonly class MfaEnrollment
{
    public function __construct(private SessionAuthentication $authentication) {}

    /** @return array{secret: string, expires_in: int} */
    public function start(Request $request, string $email, #[SensitiveParameter] string $password): array
    {
        $request->session()->forget(['apollo.enrollment', 'apollo.recovery']);
        $candidate = $this->authentication->enrollmentCandidate($email, $password);
        if ($candidate === null) {
            throw new EnrollmentRejected('invalid_credentials');
        }
        $user = $candidate['user'];
        $secret = AppAuthentication::make()->generateSecret();
        $request->session()->regenerate();
        // Database sessions are encoded, not encrypted. Encrypt the pending secret too.
        $request->session()->put('apollo.enrollment', Crypt::encryptString(json_encode([
            'user_id' => (int) $user->getAuthIdentifier(), 'fingerprint' => $candidate['fingerprint'],
            'secret'  => $secret, 'issued_at' => time(),
        ], JSON_THROW_ON_ERROR)));

        return ['secret' => $secret, 'expires_in' => 300];
    }

    /** @return list<string> */
    public function confirm(Request $request, #[SensitiveParameter] string $code): array
    {
        $encrypted = $request->session()->get('apollo.enrollment');
        if (! is_string($encrypted)) {
            throw new EnrollmentRejected('enrollment_invalid');
        }
        $challenge = json_decode(Crypt::decryptString($encrypted), true, flags: JSON_THROW_ON_ERROR);
        if (! is_array($challenge) || ! is_int($challenge['issued_at'] ?? null) ||
            $challenge['issued_at'] > time() || $challenge['issued_at'] <= time() - 300) {
            $request->session()->forget('apollo.enrollment');
            throw new EnrollmentRejected('enrollment_invalid');
        }
        $key = 'apollo.enrollment.'.hash_hmac('sha256', (string) $challenge['user_id'], (string) config('app.key'));
        if (! in_array(config('cache.default'), ['database', 'redis'], true) || ! (Cache::getStore() instanceof LockProvider)) {
            throw new RuntimeException('MFA requires a shared locking cache.');
        }

        return Cache::lock($key.'.lock', 15)->block(10, fn (): array => $this->activate($request, $challenge, $code, $key));
    }

    /** @param array{user_id: int, fingerprint: string, secret: string, issued_at: int} $challenge
     * @return list<string>
     */
    private function activate(Request $request, #[SensitiveParameter] array $challenge, #[SensitiveParameter] string $code, string $key): array
    {
        // Serialize the shared attempt budget too, not just successful activation.
        if (RateLimiter::tooManyAttempts($key, 5)) {
            $request->session()->forget('apollo.enrollment');
            throw new EnrollmentRejected('too_many_attempts');
        }
        RateLimiter::hit($key, 300);
        try {
            [$user, $recovery, $fingerprint] = DB::transaction(function () use ($challenge, $code): array {
                $query = (new User)->newQuery();
                $query->whereKey($challenge['user_id']);
                $query->lockForUpdate();
                $user = $query->first();
                // Canonical row lock serializes competing sessions; never overwrite existing MFA.
                if ($challenge['issued_at'] <= time() - 300 || ! ($user instanceof User) || ! $this->authentication->eligibleForEnrollment($user) ||
                    ! hash_equals($this->authentication->fingerprint($user), $challenge['fingerprint'])) {
                    throw new EnrollmentRejected('enrollment_invalid');
                }
                $mfa = AppAuthentication::make()->codeWindow(1)->recoverable();
                if (! $mfa->verifyCode($code, $challenge['secret'], shouldPreventCodeReuse: true)) {
                    throw new EnrollmentRejected('invalid_code');
                }
                $recovery = $mfa->generateRecoveryCodes();
                $mfa->saveSecret($user, $challenge['secret']);
                $mfa->saveRecoveryCodes($user, $recovery);
                DB::table('apollo_identity_security_events')->insert([
                    'id'          => (string) Str::uuid(), 'user_id' => $user->getKey(),
                    'operator_id' => config('apollo.operator_id'), 'event' => 'mfa_enrolled',
                    'occurred_at' => gmdate('c'),
                ]);

                return [$user, $recovery, $this->authentication->fingerprint($user)];
            });
        } catch (EnrollmentRejected $error) {
            if ($error->reason !== 'invalid_code') {
                $request->session()->forget('apollo.enrollment');
            }
            throw $error;
        }
        $request->session()->forget('apollo.enrollment');
        $this->authentication->completeEnrollment($request, $user, $fingerprint);

        return $recovery;
    }
}
