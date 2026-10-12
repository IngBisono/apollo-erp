<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Apollo\Identity\Application\MfaRecoveryCredentials;
use Apollo\Identity\Domain\AccessDenied;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use RuntimeException;
use Webkul\Security\Models\User;

final readonly class CanonicalMfaRecoveryCredentials implements MfaRecoveryCredentials
{
    public function __construct(private SessionAuthentication $authentication, private Request $request,
        private ConnectionInterface $database) {}

    public function requireVerifiedApprover(int $actorUserId, string $operatorId): void
    {
        $this->requireTransaction();
        $user = $this->request->user('web');
        if (! ($user instanceof User) || (int) $user->getAuthIdentifier() !== $actorUserId ||
            config('apollo.operator_id') !== $operatorId || ! $this->authentication->valid($this->request) ||
            $this->request->session()->get('apollo.authentication.mfa_verified') !== true) {
            throw new AccessDenied;
        }
    }

    public function revoke(int $targetUserId): void
    {
        $this->requireTransaction();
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
        // Keep canonical encrypted casts, but do not trigger unrelated partner
        // synchronization hooks for a security-only transition. Grant audit and
        // epoch are committed by the use case in this same transaction.
        $user->forceFill(['app_authentication_secret' => null, 'app_authentication_recovery_codes' => null,
            'remember_token'                          => Str::random(60)])->saveQuietly();
        $this->database->table('sessions')->where('user_id', $targetUserId)->delete();
        // In-flight requests may write an old session after deletion; pending
        // plus the new epoch still fences that captured authentication proof.
    }

    private function requireTransaction(): void
    {
        if ($this->database->transactionLevel() < 1 || $this->database !== (new User)->getConnection()) {
            throw new RuntimeException('MFA recovery requires the canonical locked transaction.');
        }
    }
}
