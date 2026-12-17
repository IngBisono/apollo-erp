<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\Authorization;
use Apollo\Identity\Domain\Capability;
use Apollo\Identity\Domain\Membership;
use Apollo\Identity\Domain\ResourceScope;
use DateTimeImmutable;

final readonly class IdentityAccess
{
    public function __construct(private IdentityDirectory $directory, private Authorization $authorization) {}

    /** @return list<Membership> */
    public function memberships(int $userId, string $operatorId, DateTimeImmutable $now): array
    {
        if (! $this->directory->isActive($userId)) {
            throw new AccessDenied;
        }

        return array_values(array_filter($this->directory->memberships($userId, $operatorId),
            function (Membership $membership) use ($operatorId, $now): bool {
                try {
                    $this->authorization->requireCurrent($membership, $operatorId, $now);

                    return true;
                } catch (AccessDenied) {
                    return false;
                }
            }));
    }

    public function select(int $userId, string $operatorId, string $membershipId, DateTimeImmutable $now): Membership
    {
        if (! $this->directory->isActive($userId)) {
            throw new AccessDenied;
        }
        $membership = $this->directory->membership($userId, $operatorId, $membershipId);
        if ($membership === null || $membership->userId !== $userId) {
            throw new AccessDenied;
        }
        $this->authorization->requireCurrent($membership, $operatorId, $now);

        return $membership;
    }

    public function authorize(
        int $userId,
        string $operatorId,
        string $membershipId,
        Capability $capability,
        ResourceScope $resource,
        DateTimeImmutable $now,
    ): Membership {
        $membership = $this->select($userId, $operatorId, $membershipId, $now);
        // Even an administrator cannot supply a target in another deployment/operator.
        if ($resource->operatorId !== $operatorId) {
            throw new AccessDenied;
        }
        $this->authorization->requireCapability($membership, $capability, $resource, $now);

        return $membership;
    }

    /** @param list<Capability> $capabilities */
    public function authorizeOperatorCatalog(int $userId, string $operatorId, string $membershipId, array $capabilities, DateTimeImmutable $now): Membership
    {
        $membership = $this->select($userId, $operatorId, $membershipId, $now);
        // Shared master data has neither a branch nor a salesperson assignment.
        $this->authorization->requireAnyCapability($membership, $capabilities, $operatorId, $now);

        return $membership;
    }
}
