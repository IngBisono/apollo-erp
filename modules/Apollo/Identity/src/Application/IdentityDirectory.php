<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

use Apollo\Identity\Domain\Membership;

interface IdentityDirectory
{
    public function isActive(int $userId): bool;

    /** @return list<Membership> */
    public function memberships(int $userId, string $operatorId): array;

    public function membership(int $userId, string $operatorId, string $membershipId): ?Membership;
}
