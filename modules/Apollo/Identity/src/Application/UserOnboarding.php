<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\Capability;
use Apollo\Identity\Domain\Membership;
use Apollo\Identity\Domain\MembershipChange;
use Apollo\Identity\Domain\MembershipConflict;
use Apollo\Identity\Domain\ResourceScope;
use Apollo\Identity\Domain\UserInvitation;
use DateTimeImmutable;
use InvalidArgumentException;

final readonly class UserOnboarding
{
    public function __construct(private IdentityAccess $access, private MembershipAdministrationStore $members,
        private UserOnboardingStore $users) {}

    /** @return array<string, mixed> */
    public function invite(int $actorUserId, string $operatorId, string $actorMembershipId, UserInvitation $input): array
    {
        return $this->members->atomic($operatorId, [$actorUserId], function () use ($actorUserId, $operatorId, $actorMembershipId, $input): array {
            $now = new DateTimeImmutable;
            $actor = $this->access->authorize($actorUserId, $operatorId, $actorMembershipId, Capability::MembersManage,
                new ResourceScope($operatorId, $input->branchId), $now);
            $previous = $this->replay($operatorId, $input, 'invitation', $actorUserId);
            if ($previous !== null) {
                return $previous;
            }

            return $this->create($operatorId, $input, 'invitation', $actor, $now);
        });
    }

    /** @return array<string, mixed> */
    public function bootstrap(string $operatorId, UserInvitation $input): array
    {
        $input->requireBootstrap();

        return $this->members->atomic($operatorId, [], function () use ($operatorId, $input): array {
            if (! $this->users->bootstrapAllowed($operatorId)) {
                throw new AccessDenied;
            }
            $previous = $this->replay($operatorId, $input, 'bootstrap', null);
            if ($previous !== null) {
                return $previous;
            }
            // A revoked or expired identity still proves this installation was initialised.
            if ($this->users->lockAndCheckInitialisation()) {
                throw new AccessDenied;
            }

            return $this->create($operatorId, $input, 'bootstrap', null, new DateTimeImmutable);
        });
    }

    private function replay(string $operatorId, UserInvitation $input, string $kind, ?int $actorUserId): ?array
    {
        $previous = $this->users->previous($input->operationId, $operatorId);
        if ($previous === null) {
            return null;
        }
        if ($previous['kind'] !== $kind || ($actorUserId !== null && $previous['actor_user_id'] !== $actorUserId) ||
            ! hash_equals($previous['fingerprint'], $input->fingerprint($operatorId, $kind))) {
            throw new MembershipConflict;
        }

        return $previous['result'];
    }

    private function create(string $operatorId, UserInvitation $input, string $kind, ?Membership $actor, DateTimeImmutable $now): array
    {
        if (! preg_match('/^[a-z0-9][a-z0-9-]{2,63}$/D', $operatorId)) {
            throw new InvalidArgumentException('Invalid operator.');
        }
        if ($this->members->find($input->operationId, $operatorId) !== null) {
            throw new MembershipConflict;
        }
        $userId = $this->users->createUser($input->name, $input->email);
        $membership = $input->membership($userId, $operatorId, $now);
        $change = new MembershipChange($input->operationId, $membership, 0, $input->reason);
        if ($actor !== null) {
            $change->requireAllowed($actor, null, $now);
        }
        $this->members->save($membership);
        // Initial console bootstrap is the only first grant without a pre-existing actor.
        $this->members->audit($actor === null ? $userId : $actor->userId,
            $actor === null ? $membership->id : $actor->id, $change, null, $now);
        $this->users->recordCommand($input->operationId, $operatorId, $kind, $input->fingerprint($operatorId, $kind));
        $this->users->sendInitialLink($userId);

        return $membership->snapshot();
    }
}
