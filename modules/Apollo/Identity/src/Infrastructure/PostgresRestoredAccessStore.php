<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Apollo\Identity\Application\RestoredAccessStore;
use PDO;
use RuntimeException;

final readonly class PostgresRestoredAccessStore implements RestoredAccessStore
{
    public function __construct(private PDO $connection) {}

    public function clearSessions(): int
    {
        // Includes unauthenticated sessions carrying enrollment or recovery state.
        return $this->execute('DELETE FROM public.sessions');
    }

    public function clearPasswordResetTokens(): int
    {
        return $this->execute('DELETE FROM public.password_reset_tokens');
    }

    public function clearRememberTokensAndMfaBackupCodes(): int
    {
        return $this->execute('UPDATE public.users SET remember_token = NULL, app_authentication_recovery_codes = NULL
            WHERE remember_token IS NOT NULL OR app_authentication_recovery_codes IS NOT NULL');
    }

    public function fenceMfaRecovery(): int
    {
        // Preserve the pending restriction. Support must issue a new recovery
        // for these accounts. Old grants stay in history at their old epochs.
        return $this->execute('UPDATE public.apollo_identity_mfa_recovery_states SET revision = revision + 1 WHERE pending');
    }

    public function clearMfaChallenges(): int
    {
        return $this->execute('UPDATE public.apollo_identity_mfa_recovery_challenges SET encrypted_secret = NULL WHERE encrypted_secret IS NOT NULL');
    }

    private function execute(string $sql): int
    {
        if (! $this->connection->inTransaction()) {
            throw new RuntimeException('Offline activation transaction required.');
        }

        $count = $this->connection->exec($sql);
        if ($count === false) {
            throw new RuntimeException('Restored access revocation unavailable.');
        }

        return $count;
    }
}
