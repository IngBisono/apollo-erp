<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

use Apollo\Identity\Domain\AccessDenied;
use DateTimeImmutable;

final readonly class MfaRecoveryMaintenance
{
    public function __construct(private MfaRecoveryStore $store) {}

    // The dedicated CLI supplies the verified installation, never HTTP input.
    public function run(string $operatorId, DateTimeImmutable $now): void
    {
        if (! preg_match('/^[a-z0-9][a-z0-9-]{2,63}$/D', $operatorId)) {
            throw new AccessDenied;
        }
        $this->store->pruneChallenges($operatorId, $now);
    }
}
