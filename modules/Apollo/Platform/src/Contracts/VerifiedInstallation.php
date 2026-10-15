<?php

declare(strict_types=1);

namespace Apollo\Platform\Contracts;

/**
 * Minimal context explicitly published after dedicated runtime binding checks.
 * These values alone do not authenticate the host owner or authorize recovery.
 */
final readonly class VerifiedInstallation
{
    public function __construct(public string $operatorId, public string $installationId) {}
}
