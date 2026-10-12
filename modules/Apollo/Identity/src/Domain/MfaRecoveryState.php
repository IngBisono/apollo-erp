<?php

declare(strict_types=1);

namespace Apollo\Identity\Domain;

use InvalidArgumentException;

final readonly class MfaRecoveryState
{
    public function __construct(public int $userId, public int $revision = 0, public bool $pending = false)
    {
        if ($userId < 1 || $revision < 0 || $revision > 2147483647 || ($pending && $revision === 0)) {
            throw new InvalidArgumentException('Invalid MFA recovery state.');
        }
    }

    public function begin(): self
    {
        return new self($this->userId, $this->revision + 1, true);
    }

    public function finish(): self
    {
        if (! $this->pending) {
            throw new AccessDenied;
        }

        // Completion fences requests created while recovery was pending, too.
        return new self($this->userId, $this->revision + 1, false);
    }
}
