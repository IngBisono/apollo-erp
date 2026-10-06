<?php

declare(strict_types=1);

namespace Apollo\Identity\Domain;

use DateTimeImmutable;

final class Authorization
{
    public function requireCurrent(Membership $membership, string $operatorId, DateTimeImmutable $now): void
    {
        if ($membership->operatorId !== $operatorId || ! $membership->isCurrent($now) ||
            $membership->profile->capabilities($membership->packageVersion) === []) {
            throw new AccessDenied;
        }
    }

    public function requireCapability(
        Membership $membership,
        Capability $capability,
        ResourceScope $resource,
        DateTimeImmutable $now,
    ): void {
        $this->requireCurrent($membership, $resource->operatorId, $now);
        if (! in_array($capability, $membership->profile->capabilities($membership->packageVersion), true)) {
            throw new AccessDenied;
        }
        if ($membership->branchId !== null && $membership->branchId !== $resource->branchId) {
            throw new AccessDenied;
        }
        // A salesperson acts on assigned opportunities, not on every record of the operator.
        if ($membership->profile === WorkProfile::Sales && $resource->assignedUserId !== $membership->userId) {
            throw new AccessDenied;
        }
    }
}
