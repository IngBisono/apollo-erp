<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Apollo\Identity\Application\MembershipAdministrationStore;
use Apollo\Identity\Application\MfaRecoveryStore;
use Apollo\Identity\Application\OwnerMfaRecoveryStore;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\Capability;
use Apollo\Identity\Domain\MembershipConflict;
use Apollo\Identity\Domain\MfaRecoveryAuthorization;
use Apollo\Identity\Domain\MfaRecoveryGrant;
use Apollo\Identity\Domain\MfaRecoveryState;
use Apollo\Identity\Domain\OwnerMfaRecoveryActor;
use Apollo\Identity\Domain\WorkProfile;
use DateTimeImmutable;
use Illuminate\Database\ConnectionInterface;
use InvalidArgumentException;
use RuntimeException;
use Webkul\Security\Models\User;

final class PostgresOwnerMfaRecoveryStore implements OwnerMfaRecoveryStore
{
    private ?string $lockedOperator = null;

    private ?int $lockedTarget = null;

    public function __construct(private readonly ConnectionInterface $database,
        private readonly MembershipAdministrationStore $administration,
        private readonly MfaRecoveryStore $recovery) {}

    public function atomic(string $operatorId, int $targetUserId, callable $operation): array
    {
        if ($this->lockedOperator !== null || $targetUserId < 1 ||
            ! preg_match('/^[a-z0-9][a-z0-9-]{2,63}$/D', $operatorId)) {
            throw new RuntimeException('Invalid owner MFA recovery transaction.');
        }

        return $this->administration->atomic($operatorId, [], function () use ($operatorId, $targetUserId, $operation): array {
            if ($this->database !== (new User)->getConnection() || $this->database->transactionLevel() < 1) {
                throw new RuntimeException('Owner MFA recovery requires the canonical transaction.');
            }
            // Resolve the complete candidate set only after the shared operator lock.
            $userIds = $this->database->table('apollo_identity_memberships')->where('operator_id', $operatorId)
                ->pluck('user_id')->map(fn ($id): int => (int) $id)->all();
            $userIds[] = $targetUserId;
            $userIds = array_values(array_unique($userIds));
            sort($userIds, SORT_NUMERIC);

            return $this->recovery->atomic($operatorId, $userIds, function () use ($operatorId, $targetUserId, $operation): array {
                $this->lockedOperator = $operatorId;
                $this->lockedTarget = $targetUserId;
                try {
                    return $operation();
                } finally {
                    $this->lockedOperator = null;
                    $this->lockedTarget = null;
                }
            });
        });
    }

    public function exclusiveUser(int $userId, string $operatorId, DateTimeImmutable $now): bool
    {
        $this->requireLocked($userId, $operatorId);

        return $this->recovery->exclusiveUser($userId, $operatorId, $now);
    }

    public function soleAdministrator(int $userId, string $operatorId, DateTimeImmutable $now): bool
    {
        $this->requireLocked($userId, $operatorId);
        $activeIds = User::query()->where('is_active', true)->whereIn('id',
            $this->database->table('apollo_identity_memberships')->select('user_id')->where('operator_id', $operatorId))
            ->pluck('id')->map(fn ($id): int => (int) $id)->all();
        $administrators = [];
        foreach ($this->database->table('apollo_identity_memberships')->where('operator_id', $operatorId)
            ->whereIn('user_id', $activeIds)->get() as $row) {
            try {
                $membership = MembershipRecord::hydrate($row);
            } catch (InvalidArgumentException) {
                throw new AccessDenied;
            }
            if ($membership === null) {
                throw new AccessDenied;
            }
            if ($membership->isCurrent($now) && $membership->branchId === null &&
                $membership->profile === WorkProfile::Administrator &&
                in_array(Capability::MembersManage, $membership->capabilities(), true)) {
                // Count identities, not membership rows; MFA absence never removes a candidate.
                $administrators[$membership->userId] = true;
            }
        }

        return count($administrators) === 1 && isset($administrators[$userId]);
    }

    public function state(int $userId): MfaRecoveryState
    {
        $this->requireLocked($userId);

        return $this->recovery->state($userId);
    }

    public function saveState(MfaRecoveryState $state, int $expectedRevision): void
    {
        $this->requireLocked($state->userId);
        $this->recovery->saveState($state, $expectedRevision);
    }

    public function previous(string $operationId, string $operatorId): ?array
    {
        $this->requireLocked($this->lockedTarget ?? 0, $operatorId);
        $row = $this->database->table('apollo_identity_mfa_recovery_grants')->where('operation_id', $operationId)->first();
        if ($row !== null && ($row->operator_id !== $operatorId || $row->actor_kind !== 'local_owner')) {
            throw new MembershipConflict;
        }

        return $row === null ? null : ['fingerprint' => $row->fingerprint,
            'user_id'                                => (int) $row->user_id, 'revision' => (int) $row->revision];
    }

    public function grant(int $userId, string $operatorId, int $revision): ?MfaRecoveryGrant
    {
        $this->requireLocked($userId, $operatorId);

        return $this->recovery->grant($userId, $operatorId, $revision);
    }

    public function saveGrant(MfaRecoveryGrant $grant, MfaRecoveryAuthorization $authorization,
        OwnerMfaRecoveryActor $actor): void
    {
        $this->requireLocked($grant->targetUserId, $grant->operatorId);
        if ($actor->operatorId !== $grant->operatorId || $authorization->targetUserId !== $grant->targetUserId ||
            $authorization->expectedRevision + 1 !== $grant->revision || $grant->consumedAt !== null) {
            throw new MembershipConflict;
        }
        $now = new DateTimeImmutable;
        if (! $this->exclusiveUser($grant->targetUserId, $grant->operatorId, $now) ||
            ! $this->soleAdministrator($grant->targetUserId, $grant->operatorId, $now)) {
            throw new AccessDenied;
        }
        $state = $this->state($grant->targetUserId);
        if (! $state->pending || $state->revision !== $grant->revision || $now < $grant->issuedAt || $now >= $grant->expiresAt) {
            throw new MembershipConflict;
        }
        $this->database->table('apollo_identity_mfa_recovery_grants')->insert([
            'user_id'               => $grant->targetUserId, 'operator_id' => $grant->operatorId, 'revision' => $grant->revision,
            'operation_id'          => $authorization->operationId, 'fingerprint' => $actor->fingerprint($authorization),
            'actor_kind'            => 'local_owner', 'actor_user_id' => null, 'actor_membership_id' => null,
            'owner_principal_id'    => $actor->principalId, 'owner_reference' => $actor->ownerReference,
            'owner_installation_id' => $actor->installationId, 'reason' => $authorization->reason,
            'evidence_reference'    => $authorization->evidenceReference, 'token_hash' => $grant->tokenHash,
            'issued_at'             => $grant->issuedAt->format('Y-m-d H:i:s.uP'),
            'expires_at'            => $grant->expiresAt->format('Y-m-d H:i:s.uP'), 'consumed_at' => null,
        ]);
    }

    private function requireLocked(int $userId, ?string $operatorId = null): void
    {
        if ($this->lockedOperator === null || $userId !== $this->lockedTarget ||
            ($operatorId !== null && $operatorId !== $this->lockedOperator) ||
            $this->database !== (new User)->getConnection() || $this->database->transactionLevel() < 1) {
            throw new RuntimeException('Owner MFA recovery requires canonical user locks.');
        }
    }
}
