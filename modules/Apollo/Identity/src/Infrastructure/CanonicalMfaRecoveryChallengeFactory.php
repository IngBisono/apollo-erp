<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Apollo\Identity\Application\MfaRecoveryChallengeFactory;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\MfaRecoveryChallenge;
use DateTimeImmutable;
use DateTimeZone;
use Filament\Auth\MultiFactor\App\AppAuthentication;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use RuntimeException;
use SensitiveParameter;
use Webkul\Security\Models\User;

final readonly class CanonicalMfaRecoveryChallengeFactory implements MfaRecoveryChallengeFactory
{
    public function __construct(private SessionAuthentication $authentication, private ConnectionInterface $database) {}

    public function requirePassword(int $userId, string $operatorId, #[SensitiveParameter] string $password): void
    {
        $user = $this->canonicalUser($userId, $operatorId);
        if (! Hash::check($password, $user->getAuthPassword())) {
            throw new AccessDenied;
        }
    }

    public function create(int $userId, string $operatorId, int $revision, string $sessionHash,
        DateTimeImmutable $now): MfaRecoveryChallenge
    {
        $user = $this->canonicalUser($userId, $operatorId);

        return new MfaRecoveryChallenge((string) Str::uuid(), $userId, $operatorId, $revision,
            $sessionHash, $this->authentication->fingerprint($user),
            Crypt::encryptString(AppAuthentication::make()->generateSecret()), $now,
            $now->setTimezone(new DateTimeZone('UTC'))->modify('+'.MfaRecoveryChallenge::TTL_SECONDS.' seconds'));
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
        if (! ($user instanceof User) || $user->getAppAuthenticationSecret() !== null) {
            throw new AccessDenied;
        }

        return $user;
    }
}
