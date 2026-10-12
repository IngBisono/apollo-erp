<?php

declare(strict_types=1);

namespace Apollo\Identity\Domain;

use DateTimeImmutable;
use DateTimeZone;
use InvalidArgumentException;
use SensitiveParameter;

final readonly class MfaRecoveryChallenge
{
    public const TTL_SECONDS = 300;

    public const MAX_ATTEMPTS = 5;

    public function __construct(
        public string $id,
        public int $targetUserId,
        public string $operatorId,
        public int $revision,
        public string $sessionHash,
        public string $fingerprint,
        #[SensitiveParameter] public string $encryptedSecret,
        public DateTimeImmutable $issuedAt,
        public DateTimeImmutable $expiresAt,
        public ?DateTimeImmutable $completedAt = null,
        public int $attempts = 0,
    ) {
        if (! preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/D', $id) ||
            $targetUserId < 1 || ! preg_match('/^[a-z0-9][a-z0-9-]{2,63}$/D', $operatorId) ||
            $revision < 1 || $revision > 2147483647 || ! preg_match('/^[a-f0-9]{64}$/D', $sessionHash) ||
            ! preg_match('/^[a-f0-9]{64}$/D', $fingerprint) || $encryptedSecret === '' || strlen($encryptedSecret) > 4096 ||
            $expiresAt != $issuedAt->setTimezone(new DateTimeZone('UTC'))->modify('+'.self::TTL_SECONDS.' seconds') ||
            ($completedAt !== null && ($completedAt < $issuedAt || $completedAt >= $expiresAt)) ||
            $attempts < 0 || $attempts > self::MAX_ATTEMPTS) {
            throw new InvalidArgumentException('Invalid MFA recovery challenge.');
        }
    }

    public function requireUsable(int $targetUserId, string $operatorId, int $revision,
        string $sessionHash, string $fingerprint, DateTimeImmutable $now): void
    {
        if ($targetUserId !== $this->targetUserId || $operatorId !== $this->operatorId ||
            $revision !== $this->revision || $this->completedAt !== null || $this->attempts >= self::MAX_ATTEMPTS ||
            $now < $this->issuedAt || $now >= $this->expiresAt ||
            ! hash_equals($this->sessionHash, $sessionHash) || ! hash_equals($this->fingerprint, $fingerprint)) {
            throw new AccessDenied;
        }
    }

    public function complete(int $targetUserId, string $operatorId, int $revision,
        string $sessionHash, string $fingerprint, DateTimeImmutable $now): self
    {
        $this->requireUsable($targetUserId, $operatorId, $revision, $sessionHash, $fingerprint, $now);

        return new self($this->id, $this->targetUserId, $this->operatorId, $this->revision,
            $this->sessionHash, $this->fingerprint, $this->encryptedSecret, $this->issuedAt, $this->expiresAt, $now, $this->attempts);
    }
}
