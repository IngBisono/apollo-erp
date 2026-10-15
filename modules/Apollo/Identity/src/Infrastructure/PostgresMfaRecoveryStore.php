<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Apollo\Identity\Application\MembershipAdministrationStore;
use Apollo\Identity\Application\MfaRecoveryStore;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\MembershipConflict;
use Apollo\Identity\Domain\MfaRecoveryAuthorization;
use Apollo\Identity\Domain\MfaRecoveryChallenge;
use Apollo\Identity\Domain\MfaRecoveryGrant;
use Apollo\Identity\Domain\MfaRecoveryState;
use DateTimeImmutable;
use Illuminate\Database\ConnectionInterface;
use InvalidArgumentException;
use RuntimeException;
use Webkul\Security\Models\User;

final class PostgresMfaRecoveryStore implements MfaRecoveryStore
{
    /** @var list<int> */
    private array $lockedUsers = [];

    private ?string $lockedOperator = null;

    public function __construct(private readonly ConnectionInterface $database,
        private readonly MembershipAdministrationStore $administration) {}

    public function atomic(string $operatorId, array $userIds, callable $operation): array
    {
        if ($this->lockedOperator !== null || $userIds === [] ||
            array_any($userIds, fn (int $id): bool => $id < 1)) {
            throw new RuntimeException('Invalid MFA recovery transaction.');
        }

        return $this->administration->atomic($operatorId, $userIds, function () use ($operatorId, $userIds, $operation): array {
            // Reuse the existing lock order rather than invent a competing lock namespace.
            if ($this->database !== (new User)->getConnection() || $this->database->transactionLevel() < 1) {
                throw new RuntimeException('MFA recovery requires the canonical transaction.');
            }
            $this->lockedUsers = $userIds;
            $this->lockedOperator = $operatorId;
            try {
                return $operation();
            } finally {
                $this->lockedUsers = [];
                $this->lockedOperator = null;
            }
        });
    }

    public function exclusiveUser(int $userId, string $operatorId, DateTimeImmutable $now): bool
    {
        $this->requireLocked($userId, $operatorId);
        if (! User::query()->whereKey($userId)->where('is_active', true)->exists()) {
            return false;
        }
        $rows = $this->database->table('apollo_identity_memberships')->where('user_id', $userId)->get();
        $current = false;
        foreach ($rows as $row) {
            // Never filter foreign history by active/profile/vigency before this check.
            if ($row->operator_id !== $operatorId) {
                return false;
            }
            $membership = MembershipRecord::hydrate($row);
            $current = $current || ($membership !== null && $membership->isCurrent($now));
        }

        return $current;
    }

    public function state(int $userId): MfaRecoveryState
    {
        $row = $this->database->table('apollo_identity_mfa_recovery_states')->where('user_id', $userId)->first();
        try {
            return $row === null ? new MfaRecoveryState($userId) :
                new MfaRecoveryState($userId, (int) $row->revision, $row->pending);
        } catch (InvalidArgumentException) {
            throw new AccessDenied;
        }
    }

    public function saveState(MfaRecoveryState $state, int $expectedRevision): void
    {
        $this->requireLocked($state->userId);
        if ($expectedRevision < 0 || $state->revision !== $expectedRevision + 1) {
            throw new MembershipConflict;
        }
        $table = $this->database->table('apollo_identity_mfa_recovery_states');
        $values = ['revision' => $state->revision, 'pending' => $state->pending];
        if ($expectedRevision === 0) {
            if (! $table->insertOrIgnore(['user_id' => $state->userId, ...$values])) {
                throw new MembershipConflict;
            }
        } elseif ($table->where('user_id', $state->userId)->where('revision', $expectedRevision)->update($values) !== 1) {
            throw new MembershipConflict;
        }
    }

    public function saveGrant(MfaRecoveryGrant $grant, MfaRecoveryAuthorization $authorization,
        int $actorUserId, string $actorMembershipId): void
    {
        $this->requireLocked($grant->targetUserId, $grant->operatorId);
        $this->requireLocked($actorUserId, $grant->operatorId);
        if (! $this->exclusiveUser($grant->targetUserId, $grant->operatorId, $grant->issuedAt)) {
            throw new AccessDenied;
        }
        $state = $this->state($grant->targetUserId);
        if (! $state->pending || $state->revision !== $grant->revision || $grant->consumedAt !== null ||
            $authorization->targetUserId !== $grant->targetUserId || $authorization->expectedRevision + 1 !== $grant->revision) {
            throw new MembershipConflict;
        }
        $this->database->table('apollo_identity_mfa_recovery_grants')->insert([
            'user_id'       => $grant->targetUserId, 'operator_id' => $grant->operatorId, 'revision' => $grant->revision,
            'operation_id'  => $authorization->operationId, 'fingerprint' => $authorization->fingerprint($grant->operatorId),
            'actor_user_id' => $actorUserId, 'actor_membership_id' => $actorMembershipId,
            'reason'        => $authorization->reason, 'evidence_reference' => $authorization->evidenceReference,
            'token_hash'    => $grant->tokenHash, 'issued_at' => $grant->issuedAt->format('Y-m-d H:i:s.uP'),
            'expires_at'    => $grant->expiresAt->format('Y-m-d H:i:s.uP'), 'consumed_at' => null,
        ]);
    }

    public function grant(int $userId, string $operatorId, int $revision): ?MfaRecoveryGrant
    {
        $this->requireLocked($userId, $operatorId);
        $row = $this->database->table('apollo_identity_mfa_recovery_grants')->where('user_id', $userId)
            ->where('operator_id', $operatorId)->where('revision', $revision)->first();
        if ($row === null) {
            return null;
        }
        try {
            return new MfaRecoveryGrant($userId, $operatorId, (int) $row->revision, $row->token_hash,
                new DateTimeImmutable($row->issued_at), new DateTimeImmutable($row->expires_at),
                $row->consumed_at === null ? null : new DateTimeImmutable($row->consumed_at));
        } catch (InvalidArgumentException) {
            throw new AccessDenied;
        }
    }

    public function consumeGrant(MfaRecoveryGrant $consumed): void
    {
        $this->requireLocked($consumed->targetUserId, $consumed->operatorId);
        if ($consumed->consumedAt !== null && ! $this->exclusiveUser($consumed->targetUserId, $consumed->operatorId, $consumed->consumedAt)) {
            throw new AccessDenied;
        }
        $state = $this->state($consumed->targetUserId);
        if ($consumed->consumedAt === null || ! $state->pending || $state->revision !== $consumed->revision) {
            throw new MembershipConflict;
        }
        if ($this->database->table('apollo_identity_mfa_recovery_grants')->where('user_id', $consumed->targetUserId)
            ->where('operator_id', $consumed->operatorId)->where('revision', $consumed->revision)
            ->where('token_hash', $consumed->tokenHash)->where('issued_at', $consumed->issuedAt->format('Y-m-d H:i:s.uP'))
            ->where('expires_at', $consumed->expiresAt->format('Y-m-d H:i:s.uP'))->whereNull('consumed_at')
            ->update(['consumed_at' => $consumed->consumedAt->format('Y-m-d H:i:s.uP')]) !== 1) {
            throw new MembershipConflict;
        }
    }

    public function previous(string $operationId, string $operatorId): ?array
    {
        $row = $this->database->table('apollo_identity_mfa_recovery_grants')->where('operation_id', $operationId)
            ->where('operator_id', $operatorId)->first();

        if ($row !== null && $row->actor_kind !== 'http_administrator') {
            // A local owner is not an ERP account; never reinterpret null as user 0.
            throw new MembershipConflict;
        }

        return $row === null ? null : ['actor_user_id' => (int) $row->actor_user_id,
            'fingerprint'                              => $row->fingerprint, 'user_id' => (int) $row->user_id, 'revision' => (int) $row->revision];
    }

    public function saveChallenge(MfaRecoveryChallenge $challenge): void
    {
        $this->requireLocked($challenge->targetUserId, $challenge->operatorId);
        $state = $this->state($challenge->targetUserId);
        $grant = $this->grant($challenge->targetUserId, $challenge->operatorId, $challenge->revision);
        if (! $this->exclusiveUser($challenge->targetUserId, $challenge->operatorId, $challenge->issuedAt)) {
            throw new AccessDenied;
        }
        if (! $state->pending || $state->revision !== $challenge->revision || $grant === null ||
            $grant->consumedAt != $challenge->issuedAt || $challenge->completedAt !== null) {
            throw new MembershipConflict;
        }
        $this->database->table('apollo_identity_mfa_recovery_challenges')->insert([
            'id'               => $challenge->id, 'user_id' => $challenge->targetUserId, 'operator_id' => $challenge->operatorId,
            'revision'         => $challenge->revision, 'session_hash' => $challenge->sessionHash, 'fingerprint' => $challenge->fingerprint,
            'encrypted_secret' => $challenge->encryptedSecret, 'issued_at' => $challenge->issuedAt->format('Y-m-d H:i:s.uP'),
            'expires_at'       => $challenge->expiresAt->format('Y-m-d H:i:s.uP'), 'completed_at' => null,
        ]);
    }

    public function challenge(int $userId, string $operatorId, int $revision): ?MfaRecoveryChallenge
    {
        $this->requireLocked($userId, $operatorId);
        $row = $this->database->table('apollo_identity_mfa_recovery_challenges')->where('user_id', $userId)
            ->where('operator_id', $operatorId)->where('revision', $revision)->first();
        if ($row === null || $row->encrypted_secret === null || $row->completed_at !== null) {
            return null;
        }
        try {
            return new MfaRecoveryChallenge($row->id, $userId, $operatorId, (int) $row->revision,
                $row->session_hash, $row->fingerprint, $row->encrypted_secret,
                new DateTimeImmutable($row->issued_at), new DateTimeImmutable($row->expires_at), attempts: (int) $row->attempts);
        } catch (InvalidArgumentException) {
            throw new AccessDenied;
        }
    }

    public function pruneChallenges(string $operatorId, DateTimeImmutable $now): void
    {
        // Expiration never releases the pending fence or restores a spent grant.
        $this->database->table('apollo_identity_mfa_recovery_challenges')->where('operator_id', $operatorId)
            ->whereNotNull('encrypted_secret')->where(function ($query) use ($now): void {
                $query->where('expires_at', '<=', $now->format('Y-m-d H:i:s.uP'))->orWhereNotNull('completed_at');
            })->update(['encrypted_secret' => null]);
    }

    public function recordChallengeAttempt(MfaRecoveryChallenge $challenge): void
    {
        $this->requireLocked($challenge->targetUserId, $challenge->operatorId);
        if ($challenge->completedAt !== null || $challenge->attempts >= MfaRecoveryChallenge::MAX_ATTEMPTS ||
            $this->database->table('apollo_identity_mfa_recovery_challenges')->where('id', $challenge->id)
                ->where('user_id', $challenge->targetUserId)->where('operator_id', $challenge->operatorId)
                ->where('revision', $challenge->revision)->where('attempts', $challenge->attempts)
                ->where('session_hash', $challenge->sessionHash)->where('fingerprint', $challenge->fingerprint)
                ->where('encrypted_secret', $challenge->encryptedSecret)->whereNull('completed_at')
                ->update(['attempts' => $challenge->attempts + 1]) !== 1) {
            throw new MembershipConflict;
        }
    }

    public function completeChallenge(MfaRecoveryChallenge $challenge): void
    {
        $this->requireLocked($challenge->targetUserId, $challenge->operatorId);
        if ($challenge->completedAt === null ||
            $this->database->table('apollo_identity_mfa_recovery_challenges')->where('id', $challenge->id)
                ->where('user_id', $challenge->targetUserId)->where('operator_id', $challenge->operatorId)
                ->where('revision', $challenge->revision)->where('attempts', $challenge->attempts + 1)
                ->where('session_hash', $challenge->sessionHash)->where('fingerprint', $challenge->fingerprint)
                ->where('encrypted_secret', $challenge->encryptedSecret)->whereNull('completed_at')
                ->update(['completed_at' => $challenge->completedAt->format('Y-m-d H:i:s.uP'), 'encrypted_secret' => null]) !== 1) {
            throw new MembershipConflict;
        }
    }

    private function requireLocked(int $userId, ?string $operatorId = null): void
    {
        if ($this->lockedOperator === null || ! in_array($userId, $this->lockedUsers, true) ||
            ($operatorId !== null && $operatorId !== $this->lockedOperator) || $this->database->transactionLevel() < 1) {
            throw new RuntimeException('MFA recovery requires canonical user locks.');
        }
    }
}
