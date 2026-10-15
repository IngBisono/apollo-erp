<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Apollo\Identity\Application\MfaRecoveryRevocation;
use Apollo\Identity\Domain\AccessDenied;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Support\Str;
use RuntimeException;
use Webkul\Security\Models\User;

final readonly class CanonicalMfaRecoveryRevocation implements MfaRecoveryRevocation
{
    public function __construct(private ConnectionInterface $database) {}

    public function revoke(int $targetUserId): void
    {
        if ($this->database->transactionLevel() < 1 || $this->database !== (new User)->getConnection()) {
            throw new RuntimeException('MFA recovery requires the canonical locked transaction.');
        }
        if (config('session.driver') !== 'database' || config('session.table') !== 'sessions' ||
            ! in_array(config('session.connection'), [null, config('database.default')], true)) {
            throw new RuntimeException('MFA recovery requires canonical database sessions.');
        }
        $query = (new User)->newQuery();
        $query->whereKey($targetUserId);
        $query->lockForUpdate();
        $user = $query->first();
        if (! ($user instanceof User)) {
            throw new AccessDenied;
        }
        // Security-only revocation avoids partner synchronization hooks. The caller
        // commits its recovery epoch and actor audit in this same transaction.
        $user->forceFill(['app_authentication_secret' => null, 'app_authentication_recovery_codes' => null,
            'remember_token'                          => Str::random(60)])->saveQuietly();
        $this->database->table('sessions')->where('user_id', $targetUserId)->delete();
        // The epoch fences old authentication even if an in-flight request saves
        // an old session again after this deletion.
    }
}
