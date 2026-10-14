<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

use Apollo\Identity\Domain\OwnerMfaRecoveryActor;

interface OwnerMfaRecoveryAuthority
{
    /** Revalidate the Platform capability, dedicated binding and protected OS owner policy.
     * Must deny missing/stale authority; neither input, environment nor TTY attests ownership.
     */
    public function current(): OwnerMfaRecoveryActor;
}
