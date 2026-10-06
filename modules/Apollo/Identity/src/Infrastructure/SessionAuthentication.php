<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Apollo\Identity\Application\IdentityAccess;
use Apollo\Identity\Domain\AccessDenied;
use DateTimeImmutable;
use Filament\Auth\MultiFactor\App\AppAuthentication;
use Illuminate\Auth\SessionGuard;
use Illuminate\Contracts\Cache\LockProvider;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cache;
use RuntimeException;
use SensitiveParameter;
use Webkul\Security\Models\User;

final readonly class SessionAuthentication
{
    public function __construct(private IdentityAccess $access) {}

    /** @param array<string, string|null> $input
     * @return array{status: string, mfa_verified: bool}
     */
    public function login(#[SensitiveParameter] array $input): array
    {
        $status = 'invalid_credentials';
        $verified = false;
        // Laravel validates credentials, timeboxes attempts and rotates the session.
        // The callback runs only after the password is valid, before guard login.
        $success = $this->guard()->attemptWhen([
            'email' => $input['email'], 'password' => $input['password'], 'is_active' => true,
        ], function (User $user) use ($input, &$status, &$verified): bool {
            try {
                $memberships = $this->access->memberships((int) $user->getAuthIdentifier(), $this->operatorId(), new DateTimeImmutable);
            } catch (AccessDenied) {
                return false;
            }
            if ($memberships === []) {
                return false;
            }
            $mfa = AppAuthentication::make()->codeWindow(1);
            $required = array_any($memberships, fn ($membership): bool => $membership->profile->requiresMfa());
            if (! $mfa->isEnabled($user)) {
                if ($required) {
                    $status = 'mfa_enrollment_required';

                    return false;
                }

                return true;
            }
            // Reject non-shared stores instead of the provider's unlocked fallback.
            if (! in_array(config('cache.default'), ['database', 'redis'], true) || ! (Cache::getStore() instanceof LockProvider)) {
                throw new RuntimeException('MFA requires a shared locking cache.');
            }
            $status = 'mfa_required';
            if (filled($input['code'] ?? null)) {
                $verified = $mfa->verifyCode($input['code'], $mfa->getSecret($user), shouldPreventCodeReuse: true);
            } elseif (filled($input['recovery_code'] ?? null) && filled($user->getAppAuthenticationRecoveryCodes())) {
                $verified = $mfa->verifyRecoveryCode($input['recovery_code'], $user);
            }

            return $verified;
        }, remember: false);

        return ['status' => $success ? 'authenticated' : $status, 'mfa_verified' => $verified];
    }

    public function stamp(Request $request, bool $mfaVerified): void
    {
        // Completing any login abandons pre-authentication challenges for other accounts.
        $request->session()->forget('apollo.enrollment');
        $request->session()->put('apollo.authentication', [
            'fingerprint' => $this->fingerprint($request->user('web')),
            'issued_at'   => time(), 'mfa_verified' => $mfaVerified,
        ]);
    }

    public function valid(Request $request): bool
    {
        $user = $request->user('web');
        $proof = $request->session()->get('apollo.authentication');
        if (! ($user instanceof User) || ! is_array($proof) || ! is_string($proof['fingerprint'] ?? null) ||
            ! is_int($proof['issued_at'] ?? null) || $proof['issued_at'] > time() ||
            $proof['issued_at'] < time() - 8 * 3600) {
            return false;
        }
        try {
            $memberships = $this->access->memberships((int) $user->getAuthIdentifier(), $this->operatorId(), new DateTimeImmutable);
        } catch (AccessDenied) {
            return false;
        }
        $privileged = array_any($memberships, fn ($membership): bool => $membership->profile->requiresMfa());
        if ($privileged && blank($user->getAppAuthenticationSecret())) {
            return false;
        }
        $requiresMfa = filled($user->getAppAuthenticationSecret()) || $privileged;

        return $memberships !== [] && (! $requiresMfa || ($proof['mfa_verified'] ?? false) === true) &&
            hash_equals($this->fingerprint($user), $proof['fingerprint']);
    }

    public function logout(Request $request): void
    {
        $this->guard()->logoutCurrentDevice();
        $request->session()->invalidate();
        $request->session()->regenerateToken();
    }

    public function fingerprint(User $user): string
    {
        return hash_hmac('sha256', $user->getAuthIdentifier().'|'.$this->operatorId().'|'.$user->getAuthPassword().'|'.$user->getAppAuthenticationSecret(), (string) config('app.key'));
    }

    public function revokeOthers(Request $request, #[SensitiveParameter] string $password): void
    {
        $verified = $request->session()->get('apollo.authentication.mfa_verified') === true;
        $this->guard()->logoutOtherDevices($password);
        $this->stamp($request, $verified);
    }

    public function enrollmentCandidate(string $email, #[SensitiveParameter] string $password): ?User
    {
        if (! $this->guard()->validate(['email' => $email, 'password' => $password, 'is_active' => true])) {
            return null;
        }
        $user = $this->guard()->getLastAttempted();

        return $user instanceof User && $this->eligibleForEnrollment($user) ? $user : null;
    }

    public function eligibleForEnrollment(User $user): bool
    {
        if (filled($user->getAppAuthenticationSecret())) {
            return false;
        }
        try {
            return $this->access->memberships((int) $user->getAuthIdentifier(), $this->operatorId(), new DateTimeImmutable) !== [];
        } catch (AccessDenied) {
            return false;
        }
    }

    public function completeEnrollment(Request $request, User $user): void
    {
        $this->guard()->login($user, remember: false);
        $request->session()->regenerate();
        $this->stamp($request, true);
    }

    private function guard(): SessionGuard
    {
        $guard = Auth::guard('web');
        if (! ($guard instanceof SessionGuard)) {
            throw new RuntimeException('Apollo requires the standard session guard.');
        }

        return $guard;
    }

    private function operatorId(): string
    {
        $value = config('apollo.operator_id');
        if (! is_string($value) || ! preg_match('/^[a-z0-9][a-z0-9-]{2,63}$/D', $value)) {
            throw new AccessDenied;
        }

        return $value;
    }
}
