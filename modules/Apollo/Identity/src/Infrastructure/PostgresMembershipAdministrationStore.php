<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Apollo\Identity\Application\MembershipAdministrationStore;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\Membership;
use Apollo\Identity\Domain\MembershipChange;
use Apollo\Identity\Domain\MembershipConflict;
use DateTimeImmutable;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\PostgresConnection;
use RuntimeException;
use Webkul\Security\Models\User;

final readonly class PostgresMembershipAdministrationStore implements MembershipAdministrationStore
{
    public function __construct(private ConnectionInterface $database) {}

    public function atomic(string $operatorId, array $userIds, callable $operation): array
    {
        if (! ($this->database instanceof PostgresConnection)) {
            throw new RuntimeException('Membership administration requires PostgreSQL.');
        }

        return $this->database->transaction(function () use ($operatorId, $userIds, $operation): array {
            // Serialize grants/revocations even when they concern different rows of one operator.
            // Bound SQL parameters and a dedicated hash namespace; no caller-provided lock key.
            $hash = hash('sha256', 'apollo.identity.administration.'.$operatorId);
            $keys = array_map(fn (string $part): int => ($value = (int) hexdec($part)) >= 2147483648 ? $value - 4294967296 : $value,
                [substr($hash, 0, 8), substr($hash, 8, 8)]);
            $this->database->select('SELECT pg_advisory_xact_lock(?, ?)', $keys);
            if ((new User)->getConnection() !== $this->database) {
                throw new RuntimeException('Identity users and audit must share the transaction connection.');
            }
            User::query()->whereIn('id', array_unique($userIds))->orderBy('id')->lockForUpdate()->get();

            return $operation();
        });
    }

    public function linkedUser(int $userId, string $operatorId): bool
    {
        return User::query()->whereKey($userId)->where('is_active', true)->exists() &&
            $this->database->table('apollo_identity_memberships')->where('user_id', $userId)->where('operator_id', $operatorId)->exists();
    }

    public function find(string $membershipId, string $operatorId): ?Membership
    {
        $row = $this->database->table('apollo_identity_memberships')->where('id', $membershipId)->where('operator_id', $operatorId)->first();
        if ($row === null) {
            // Never overwrite an opaque ID belonging to another operator.
            if ($this->database->table('apollo_identity_memberships')->where('id', $membershipId)->exists()) {
                throw new AccessDenied;
            }

            return null;
        }
        $membership = MembershipRecord::hydrate($row);
        if ($membership === null) {
            throw new AccessDenied;
        }

        return $membership;
    }

    public function previous(string $operationId, string $operatorId): ?array
    {
        $row = $this->database->table('apollo_identity_membership_changes')->where('operation_id', $operationId)->where('operator_id', $operatorId)->first();
        if ($row !== null && $row->command_type !== null) {
            throw new MembershipConflict;
        }

        return $row === null ? null : ['actor_user_id' => (int) $row->actor_user_id, 'fingerprint' => $row->fingerprint,
            'result'                                   => json_decode($row->after, true, flags: JSON_THROW_ON_ERROR)];
    }

    public function save(Membership $membership): void
    {
        $values = ['profile'     => $membership->profile->value, 'package_version' => $membership->packageVersion,
            'additional_package' => $membership->additionalPackage?->value, 'branch_id' => $membership->branchId,
            'active'             => $membership->active, 'starts_at' => $membership->startsAt->format('c'),
            'ends_at'            => $membership->endsAt?->format('c'), 'revision' => $membership->revision, 'updated_at' => gmdate('c')];
        $values['support_ticket'] = $membership->supportTicket;
        if ($membership->revision === 1) {
            $this->database->table('apollo_identity_memberships')->insert([...$values, 'id' => $membership->id,
                'user_id'                                                                   => $membership->userId, 'operator_id' => $membership->operatorId, 'created_at' => gmdate('c')]);
        } elseif ($this->database->table('apollo_identity_memberships')->where('id', $membership->id)
            ->where('operator_id', $membership->operatorId)->where('user_id', $membership->userId)
            ->where('revision', $membership->revision - 1)->update($values) !== 1) {
            throw new MembershipConflict;
        }
    }

    public function audit(int $actorUserId, string $actorMembershipId, MembershipChange $change, ?Membership $before, DateTimeImmutable $now): void
    {
        $this->database->table('apollo_identity_membership_changes')->insert([
            'operation_id'  => $change->operationId, 'operator_id' => $change->desired->operatorId,
            'actor_user_id' => $actorUserId, 'actor_membership_id' => $actorMembershipId,
            'membership_id' => $change->desired->id, 'fingerprint' => $change->fingerprint(), 'reason' => $change->reason,
            'before'        => $before === null ? null : json_encode($before->snapshot(), JSON_THROW_ON_ERROR),
            'after'         => json_encode($change->desired->snapshot(), JSON_THROW_ON_ERROR), 'occurred_at' => $now->format('c'),
        ]);
    }
}
