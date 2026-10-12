<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

use Apollo\Identity\Domain\MfaRecoveryChallenge;
use DateTimeImmutable;
use SensitiveParameter;

interface MfaRecoveryChallengeFactory
{
    public function requirePassword(int $userId, string $operatorId, #[SensitiveParameter] string $password): void;

    public function create(int $userId, string $operatorId, int $revision, string $sessionHash,
        DateTimeImmutable $now): MfaRecoveryChallenge;
}
