<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

interface MfaRecoveryRevocation
{
    /** Revoke canonical factors and sessions in the caller's locked transaction.
     * Does not change password, memberships or permissions, and grants no authority by itself.
     */
    public function revoke(int $targetUserId): void;
}
