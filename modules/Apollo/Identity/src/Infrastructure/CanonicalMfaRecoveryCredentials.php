<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Apollo\Identity\Application\MfaRecoveryCredentials;
use Apollo\Identity\Application\MfaRecoveryRevocation;
use Apollo\Identity\Domain\AccessDenied;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Http\Request;
use RuntimeException;
use Webkul\Security\Models\User;

final readonly class CanonicalMfaRecoveryCredentials implements MfaRecoveryCredentials
{
    public function __construct(private SessionAuthentication $authentication, private Request $request,
        private ConnectionInterface $database, private MfaRecoveryRevocation $revocation) {}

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
        $this->revocation->revoke($targetUserId);
    }

    private function requireTransaction(): void
    {
        if ($this->database->transactionLevel() < 1 || $this->database !== (new User)->getConnection()) {
            throw new RuntimeException('MFA recovery requires the canonical locked transaction.');
        }
    }
}
