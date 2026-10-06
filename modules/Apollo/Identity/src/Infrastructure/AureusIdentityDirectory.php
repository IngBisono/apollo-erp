<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Apollo\Identity\Application\IdentityDirectory;
use Apollo\Identity\Domain\Membership;
use Apollo\Identity\Domain\WorkProfile;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\ConnectionInterface;
use Webkul\Security\Models\User;

final readonly class AureusIdentityDirectory implements IdentityDirectory
{
    public function __construct(private ConnectionInterface $database) {}

    public function isActive(int $userId): bool
    {
        // The upstream model handles soft deletion. No role or company flag bypasses Apollo membership.
        return User::query()->whereKey($userId)->where('is_active', true)->exists();
    }

    public function memberships(int $userId, string $operatorId): array
    {
        $rows = $this->database->table('apollo_identity_memberships')->where('user_id', $userId)
            ->where('operator_id', $operatorId)->orderBy('id')->get();
        $memberships = [];
        foreach ($rows as $row) {
            $membership = $this->hydrate($row);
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

        return $row === null ? null : $this->hydrate($row);
    }

    private function hydrate(object $row): ?Membership
    {
        $profile = WorkProfile::tryFrom($row->profile);
        if ($profile === null) {
            return null;
        }

        return new Membership($row->id, (int) $row->user_id, $row->operator_id, $profile,
            (int) $row->package_version, (bool) $row->active, new DateTimeImmutable($row->starts_at, new DateTimeZone('UTC')),
            $row->ends_at === null ? null : new DateTimeImmutable($row->ends_at, new DateTimeZone('UTC')), $row->branch_id);
    }
}
