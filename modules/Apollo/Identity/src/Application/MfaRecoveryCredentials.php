<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

interface MfaRecoveryCredentials
{
    /** Revalidate the trusted request's canonical MFA proof inside the user locks. */
    public function requireVerifiedApprover(int $actorUserId, string $operatorId): void;

    /** Revoke only canonical factors and sessions in the same locked transaction. */
    public function revoke(int $targetUserId): void;
}
