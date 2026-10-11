<?php

declare(strict_types=1);

namespace Apollo\Identity\Domain;

use DateTimeImmutable;
use DateTimeZone;
use InvalidArgumentException;
use SensitiveParameter;

final readonly class MfaRecoveryGrant
{
    public const TTL_SECONDS = 600;

    public function __construct(
        public int $targetUserId,
        public string $operatorId,
        public int $revision,
        public string $tokenHash,
        public DateTimeImmutable $issuedAt,
        public DateTimeImmutable $expiresAt,
        public ?DateTimeImmutable $consumedAt = null,
    ) {
        if ($targetUserId < 1 || ! preg_match('/^[a-z0-9][a-z0-9-]{2,63}$/D', $operatorId) ||
            $revision < 1 || $revision > 2147483647 || ! preg_match('/^[a-f0-9]{64}$/D', $tokenHash) ||
            $expiresAt != $issuedAt->setTimezone(new DateTimeZone('UTC'))->modify('+'.self::TTL_SECONDS.' seconds') ||
            ($consumedAt !== null && ($consumedAt < $issuedAt || $consumedAt >= $expiresAt))) {
            throw new InvalidArgumentException('Invalid MFA recovery grant.');
        }
    }

    public static function issue(int $targetUserId, string $operatorId, int $revision,
        #[SensitiveParameter] string $token, DateTimeImmutable $now): self
    {
        // The infrastructure generates 32 random bytes; the domain stores only
        // their digest, never the one-time value handed personally to the user.
        if (! preg_match('/^[a-f0-9]{64}$/D', $token)) {
            throw new InvalidArgumentException('Invalid MFA recovery token.');
        }

        return new self($targetUserId, $operatorId, $revision, hash('sha256', $token), $now,
            $now->setTimezone(new DateTimeZone('UTC'))->modify('+'.self::TTL_SECONDS.' seconds'));
    }

    public function requireUsable(#[SensitiveParameter] string $token, int $targetUserId,
        string $operatorId, int $revision, DateTimeImmutable $now): void
    {
        if (! preg_match('/^[a-f0-9]{64}$/D', $token) || $targetUserId !== $this->targetUserId ||
            $operatorId !== $this->operatorId || $revision !== $this->revision || $this->consumedAt !== null ||
            $now < $this->issuedAt || $now >= $this->expiresAt || ! hash_equals($this->tokenHash, hash('sha256', $token))) {
            throw new AccessDenied;
        }
    }

    public function consume(#[SensitiveParameter] string $token, int $targetUserId,
        string $operatorId, int $revision, DateTimeImmutable $now): self
    {
        $this->requireUsable($token, $targetUserId, $operatorId, $revision, $now);

        // This immutable transition is not a database lock. The store must
        // persist it atomically with creation of the session-bound challenge.
        return new self($this->targetUserId, $this->operatorId, $this->revision, $this->tokenHash,
            $this->issuedAt, $this->expiresAt, $now);
    }
}
