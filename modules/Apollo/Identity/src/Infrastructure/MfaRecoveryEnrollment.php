<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Apollo\Identity\Application\MfaRecoveryChallengeConfirm;
use Apollo\Identity\Application\MfaRecoveryChallengeStart;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\EnrollmentRejected;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Timebox;
use SensitiveParameter;
use Webkul\Security\Models\User;

final readonly class MfaRecoveryEnrollment
{
    private const MINIMUM_DENIAL_MICROSECONDS = 200_000;

    public function __construct(private MfaRecoveryChallengeStart $start,
        private MfaRecoveryChallengeConfirm $confirm, private SessionAuthentication $authentication,
        private Timebox $timebox) {}

    /** @return array{secret: string, expires_in: int} */
    public function start(Request $request, string $email, #[SensitiveParameter] string $password,
        #[SensitiveParameter] string $token): array
    {
        $request->session()->forget(['apollo.enrollment', 'apollo.recovery']);
        // Failed credentials must not invalidate the client's CSRF token: the
        // failure envelope cannot return a replacement. Retire the old ID now,
        // and rotate CSRF only when the private success response can deliver it.
        $request->session()->migrate(true);

        // Mirror Laravel's login denial floor for unknown accounts and invalid
        // canonical credentials; a generic error body alone hides no timing.
        return $this->timebox->dontReturnEarly()->call(function (Timebox $timebox) use ($request, $email, $password, $token): array {
            $user = User::query()->where('email', $email)->where('is_active', true)->first();
            if (! ($user instanceof User)) {
                throw new EnrollmentRejected('invalid_credentials');
            }
            try {
                $challenge = $this->start->start((int) $user->getAuthIdentifier(), $this->operatorId(),
                    $password, $token, $this->sessionHash($request));
            } catch (AccessDenied) {
                throw new EnrollmentRejected('invalid_credentials');
            }
            // No secret or personal grant in the session payload; the canonical store
            // owns the encrypted challenge and its single-use/attempt state.
            $request->session()->put('apollo.recovery', ['user_id' => $challenge->targetUserId, 'challenge_id' => $challenge->id]);
            $request->session()->regenerateToken();
            $secret = Crypt::decryptString($challenge->encryptedSecret);
            $timebox->returnEarly();

            return ['secret' => $secret, 'expires_in' => 300];
        }, self::MINIMUM_DENIAL_MICROSECONDS);
    }

    /** @return list<string> */
    public function confirm(Request $request, #[SensitiveParameter] string $code): array
    {
        $context = $request->session()->get('apollo.recovery');
        if (! is_array($context) || ! is_int($context['user_id'] ?? null) || ! is_string($context['challenge_id'] ?? null)) {
            throw new EnrollmentRejected('enrollment_invalid');
        }
        try {
            $result = $this->confirm->confirm($context['user_id'], $this->operatorId(),
                $context['challenge_id'], $this->sessionHash($request), $code);
        } catch (AccessDenied) {
            $request->session()->forget('apollo.recovery');
            throw new EnrollmentRejected('enrollment_invalid');
        }
        $request->session()->forget('apollo.recovery');
        $user = User::query()->whereKey($result['user_id'])->where('is_active', true)->first();
        if (! ($user instanceof User)) {
            throw new EnrollmentRejected('enrollment_invalid');
        }
        // Never recompute the authentication seal outside the committed recovery.
        $this->authentication->completeEnrollment($request, $user, $result['fingerprint']);

        return $result['recovery_codes'];
    }

    private function sessionHash(Request $request): string
    {
        return hash_hmac('sha256', $this->operatorId().'|'.$request->session()->getId(), (string) config('app.key'));
    }

    private function operatorId(): string
    {
        $operator = config('apollo.operator_id');
        if (! is_string($operator) || ! preg_match('/^[a-z0-9][a-z0-9-]{2,63}$/D', $operator)) {
            throw new AccessDenied;
        }

        return $operator;
    }
}
