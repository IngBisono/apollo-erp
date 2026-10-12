<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Apollo\Identity\Application\MfaRecoveryActivation;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\MfaRecoveryChallenge;
use DateTimeImmutable;
use Filament\Auth\MultiFactor\App\AppAuthentication;
use Illuminate\Contracts\Cache\LockProvider;
use Illuminate\Contracts\Encryption\DecryptException;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use RuntimeException;
use SensitiveParameter;
use Webkul\Security\Models\User;

final readonly class CanonicalMfaRecoveryActivation implements MfaRecoveryActivation
{
    public function __construct(private SessionAuthentication $authentication, private ConnectionInterface $database) {}

    public function fingerprint(int $userId, string $operatorId): string
    {
        return $this->authentication->fingerprint($this->canonicalUser($userId, $operatorId));
    }

    public function verifyCode(MfaRecoveryChallenge $challenge, #[SensitiveParameter] string $code): bool
    {
        $this->canonicalUser($challenge->targetUserId, $challenge->operatorId);
        if (! in_array(config('cache.default'), ['database', 'redis'], true) || ! (Cache::getStore() instanceof LockProvider)) {
            throw new RuntimeException('MFA requires a shared locking cache.');
        }

        return preg_match('/^[0-9]{6}$/D', $code) === 1 && AppAuthentication::make()->codeWindow(1)
            ->verifyCode($code, $this->secret($challenge), shouldPreventCodeReuse: true);
    }

    public function activate(MfaRecoveryChallenge $challenge, DateTimeImmutable $now): array
    {
        $user = $this->canonicalUser($challenge->targetUserId, $challenge->operatorId);
        if ($challenge->completedAt === null || $challenge->completedAt != $now || $user->getAppAuthenticationSecret() !== null) {
            throw new AccessDenied;
        }
        $codes = AppAuthentication::make()->recoverable()->generateRecoveryCodes();
        // Reuse Filament's encrypted casts and password hasher while avoiding
        // partner synchronization hooks for a security-only canonical transition.
        $user->forceFill(['app_authentication_secret' => $this->secret($challenge),
            'app_authentication_recovery_codes'       => array_map(fn (#[SensitiveParameter] string $code): string => Hash::make($code), $codes)])->saveQuietly();
        $this->database->table('apollo_identity_security_events')->insert([
            'id'          => (string) Str::uuid(), 'user_id' => $challenge->targetUserId,
            'operator_id' => $challenge->operatorId, 'event' => 'mfa_recovered', 'occurred_at' => $now->format('Y-m-d H:i:s.uP'),
        ]);

        return $codes;
    }

    private function secret(MfaRecoveryChallenge $challenge): string
    {
        try {
            return Crypt::decryptString($challenge->encryptedSecret);
        } catch (DecryptException) {
            throw new AccessDenied;
        }
    }

    private function canonicalUser(int $userId, string $operatorId): User
    {
        if ($this->database->transactionLevel() < 1 || $this->database !== (new User)->getConnection()) {
            throw new RuntimeException('MFA recovery requires the canonical locked transaction.');
        }
        if (config('apollo.operator_id') !== $operatorId) {
            throw new AccessDenied;
        }
        $query = (new User)->newQuery();
        $query->whereKey($userId)->where('is_active', true)->lockForUpdate();
        $user = $query->first();
        if (! ($user instanceof User)) {
            throw new AccessDenied;
        }

        return $user;
    }
}
