<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\Capability;
use Apollo\Identity\Domain\MembershipChange;
use Apollo\Identity\Domain\MembershipConflict;
use Apollo\Identity\Domain\ResourceScope;
use DateTimeImmutable;

final readonly class MembershipAdministration
{
    public function __construct(private IdentityAccess $access, private MembershipAdministrationStore $store) {}

    /** @return array<string, mixed> */
    public function apply(int $actorUserId, string $operatorId, string $actorMembershipId, MembershipChange $change): array
    {
        return $this->store->atomic($operatorId, [$actorUserId, $change->desired->userId], function () use ($actorUserId, $operatorId, $actorMembershipId, $change): array {
            // Re-read authority and time after acquiring the transaction locks, not before waiting.
            $now = new DateTimeImmutable;
            $actor = $this->access->authorize($actorUserId, $operatorId, $actorMembershipId, Capability::MembersManage,
                new ResourceScope($change->desired->operatorId, $change->desired->branchId), $now);
            if ($actorUserId === $change->desired->userId || ! $this->store->linkedUser($change->desired->userId, $operatorId)) {
                throw new AccessDenied;
            }
            $previous = $this->store->previous($change->operationId, $operatorId);
            if ($previous !== null) {
                if ($previous['actor_user_id'] !== $actorUserId || ! hash_equals($previous['fingerprint'], $change->fingerprint())) {
                    throw new MembershipConflict;
                }

                return $previous['result'];
            }
            $before = $this->store->find($change->desired->id, $operatorId);
            if ($before !== null) {
                // Check the original scope too: a branch admin cannot move another branch into theirs.
                $this->access->authorize($actorUserId, $operatorId, $actorMembershipId, Capability::MembersManage,
                    new ResourceScope($operatorId, $before->branchId), $now);
            }
            $change->requireAllowed($actor, $before, $now);
            $this->store->save($change->desired);
            $this->store->audit($actorUserId, $actorMembershipId, $change, $before, $now);

            return $change->desired->snapshot();
        });
    }
}
