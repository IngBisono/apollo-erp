<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Apollo\Identity\Application\IdentityAccess;
use Apollo\Identity\Application\MfaRecoveryStore;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\EnrollmentRejected;
use DateTimeImmutable;
use Filament\Auth\MultiFactor\App\AppAuthentication;
use Illuminate\Auth\AuthenticationException;
use Illuminate\Auth\SessionGuard;
use Illuminate\Contracts\Cache\LockProvider;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Validation\ValidationException;
use RuntimeException;
use SensitiveParameter;
use Webkul\Security\Models\User;

final readonly class SessionAuthentication
{
    public function __construct(private IdentityAccess $access, private MfaRecoveryStore $recovery) {}

    /** @param array{email: string, password: string, code?: ?string, recovery_code?: ?string} $input
     * @return array{status: string, mfa_verified: bool, fingerprint: string}
     */
    public function login(#[SensitiveParameter] array $input): array
    {
        return DB::transaction(function () use ($input): array {
            // Hold the canonical row through credential validation, MFA code consumption
            // and Laravel's password rehash; recovery must not interleave those writes.
            $user = $this->currentUser($input['email'], lock: true);

            return $this->attempt($input, $user instanceof User ? (int) $user->getAuthIdentifier() : null);
        });
    }

    /** @param array{email: string, password: string, code?: ?string, recovery_code?: ?string} $input
     * @return array{status: string, mfa_verified: bool, fingerprint: string}
     */
    private function attempt(#[SensitiveParameter] array $input, ?int $lockedUserId): array
    {
        $status = 'invalid_credentials';
        $verified = false;
        // Laravel validates credentials, timeboxes attempts and rotates the session.
        // The callback runs only after the password is valid, before guard login.
        $success = $this->guard()->attemptWhen([
            'email' => $input['email'], 'password' => $input['password'], 'is_active' => true,
        ], function (User $user) use ($input, $lockedUserId, &$status, &$verified): bool {
            if ((int) $user->getAuthIdentifier() !== $lockedUserId ||
                $this->recovery->state($lockedUserId)->pending) {
                return false;
            }
            try {
                $memberships = $this->access->memberships((int) $user->getAuthIdentifier(), $this->operatorId(), new DateTimeImmutable);
            } catch (AccessDenied) {
                return false;
            }
            if ($memberships === []) {
                return false;
            }
            $mfa = AppAuthentication::make()->codeWindow(1);
            $required = array_any($memberships, fn ($membership): bool => $membership->requiresMfa());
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

        $user = $this->guard()->user();
        if ($success && ! ($user instanceof User)) {
            throw new RuntimeException('Apollo requires the canonical user provider.');
        }

        return ['status'  => $success ? 'authenticated' : $status, 'mfa_verified' => $verified,
            'fingerprint' => $success ? $this->fingerprint($user) : ''];
    }

    public function stamp(Request $request, bool $mfaVerified, string $fingerprint): void
    {
        // Completing any login abandons pre-authentication challenges for other accounts.
        $request->session()->forget(['apollo.enrollment', 'apollo.recovery']);
        $request->session()->put('apollo.authentication', [
            // A response after recovery must never re-seal older credentials with a newer epoch.
            'fingerprint' => $fingerprint,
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
        // A guard may carry a model loaded before a competing canonical write.
        $user = $this->currentUser((int) $user->getAuthIdentifier());
        if (! ($user instanceof User)) {
            return false;
        }
        try {
            if ($this->recovery->state((int) $user->getAuthIdentifier())->pending) {
                return false;
            }
            $memberships = $this->access->memberships((int) $user->getAuthIdentifier(), $this->operatorId(), new DateTimeImmutable);
        } catch (AccessDenied) {
            return false;
        }
        $privileged = array_any($memberships, fn ($membership): bool => $membership->requiresMfa());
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
        $revision = $this->recovery->state((int) $user->getAuthIdentifier())->revision;

        return hash_hmac('sha256', $user->getAuthIdentifier().'|'.$this->operatorId().'|'.$user->getAuthPassword().'|'.$user->getAppAuthenticationSecret().'|'.$revision, (string) config('app.key'));
    }

    public function revokeOthers(Request $request, #[SensitiveParameter] string $password): void
    {
        $verified = $request->session()->get('apollo.authentication.mfa_verified') === true;
        $result = DB::transaction(function () use ($request, $password): array {
            $user = $this->currentUser((int) $request->user('web')->getAuthIdentifier(), lock: true);
            if (! ($user instanceof User)) {
                throw new AuthenticationException;
            }
            $this->guard()->setUser($user);
            if (! $this->valid($request)) {
                throw new AuthenticationException;
            }
            if (! Hash::check($password, $user->getAuthPassword())) {
                throw ValidationException::withMessages(['password' => 'Credenciales incorrectas.']);
            }
            $this->guard()->logoutOtherDevices($password);

            return ['fingerprint' => $this->fingerprint($user)];
        });
        $this->stamp($request, $verified, $result['fingerprint']);
    }

    /** @return array{user: User, fingerprint: string}|null */
    public function enrollmentCandidate(string $email, #[SensitiveParameter] string $password): ?array
    {
        return DB::transaction(function () use ($email, $password): ?array {
            $locked = $this->currentUser($email, lock: true);
            if (! $this->guard()->validate(['email' => $email, 'password' => $password, 'is_active' => true])) {
                return null;
            }
            $user = $this->guard()->getLastAttempted();

            return $user instanceof User && $locked instanceof User && $user->getKey() === $locked->getKey() &&
                $this->eligibleForEnrollment($user) ? ['user' => $user, 'fingerprint' => $this->fingerprint($user)] : null;
        });
    }

    public function eligibleForEnrollment(User $user): bool
    {
        if (filled($user->getAppAuthenticationSecret()) || $this->recovery->state((int) $user->getAuthIdentifier())->pending) {
            return false;
        }
        try {
            return $this->access->memberships((int) $user->getAuthIdentifier(), $this->operatorId(), new DateTimeImmutable) !== [];
        } catch (AccessDenied) {
            return false;
        }
    }

    public function completeEnrollment(Request $request, User $user, string $fingerprint): void
    {
        $this->guard()->login($user, remember: false);
        $request->session()->regenerate();
        $this->stamp($request, true, $fingerprint);
        if (! $this->valid($request)) {
            $this->logout($request);
            throw new EnrollmentRejected('enrollment_invalid');
        }
    }

    private function currentUser(string|int $identity, bool $lock = false): ?User
    {
        $query = (new User)->newQuery();
        if (is_int($identity)) {
            $query->whereKey($identity);
        } else {
            $query->where('email', $identity);
        }
        $query->where('is_active', true);
        if ($lock) {
            $query->lockForUpdate();
        }
        $user = $query->first();

        return $user instanceof User ? $user : null;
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
