<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

use Apollo\Identity\Contracts\RestoredAccessRevocation;

final readonly class RevokeRestoredAccess implements RestoredAccessRevocation
{
    public function __construct(private RestoredAccessStore $store) {}

    public function revoke(): array
    {
        return [
            'sessions'                                          => $this->store->clearSessions(),
            'password_reset_tokens'                             => $this->store->clearPasswordResetTokens(),
            'accounts_with_remember_tokens_or_mfa_backup_codes' => $this->store->clearRememberTokensAndMfaBackupCodes(),
            'mfa_recovery_epochs'                               => $this->store->fenceMfaRecovery(),
            'mfa_recovery_challenges'                           => $this->store->clearMfaChallenges(),
        ];
    }
}
