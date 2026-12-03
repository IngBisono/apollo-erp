<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

interface RestoredAccessStore
{
    public function clearSessions(): int;

    public function clearPasswordResetTokens(): int;

    public function clearRememberTokensAndMfaBackupCodes(): int;

    public function fenceMfaRecovery(): int;

    public function clearMfaChallenges(): int;
}
