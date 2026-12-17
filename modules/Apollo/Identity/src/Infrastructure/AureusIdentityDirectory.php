<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Apollo\Identity\Application\IdentityDirectory;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Domain\Membership;
use Illuminate\Database\ConnectionInterface;
use Webkul\Security\Models\User;

final readonly class AureusIdentityDirectory implements ActorNames, IdentityDirectory
{
    public function __construct(private ConnectionInterface $database) {}

    public function isActive(int $userId): bool
    {
        // The upstream model handles soft deletion. No role or company flag bypasses Apollo membership.
        return User::query()->whereKey($userId)->where('is_active', true)->exists();
    }

    public function lookup(array $userIds): array
    {
        return $userIds === [] ? [] : User::query()->whereKey($userIds)->pluck('name', 'id')->all();
    }

    public function memberships(int $userId, string $operatorId): array
    {
        $rows = $this->database->table('apollo_identity_memberships')->where('user_id', $userId)
            ->where('operator_id', $operatorId)->orderBy('id')->get();
        $memberships = [];
        foreach ($rows as $row) {
            $membership = MembershipRecord::hydrate($row);
            if ($membership !== null) {
                $memberships[] = $membership;
            }
        }

        return $memberships;
    }

    public function membership(int $userId, string $operatorId, string $membershipId): ?Membership
    {
        $row = $this->database->table('apollo_identity_memberships')->where('user_id', $userId)
            ->where('operator_id', $operatorId)->where('id', $membershipId)->first();

        return $row === null ? null : MembershipRecord::hydrate($row);
    }
}
