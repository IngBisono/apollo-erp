<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

use Apollo\Identity\Domain\MfaRecoveryChallenge;
use DateTimeImmutable;
use SensitiveParameter;

interface MfaRecoveryActivation
{
    public function fingerprint(int $userId, string $operatorId): string;

    public function verifyCode(MfaRecoveryChallenge $challenge, #[SensitiveParameter] string $code): bool;

    /** @return list<string> */
    public function activate(MfaRecoveryChallenge $challenge, DateTimeImmutable $now): array;
}
