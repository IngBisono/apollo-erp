<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\Capability;
use Apollo\Identity\Domain\Membership;
use Apollo\Identity\Domain\ResourceScope;
use DateTimeImmutable;
use InvalidArgumentException;

final readonly class MembershipQueries
{
    public const PAGE_SIZE = 25;

    public const MAX_PAGE = 1000;

    public function __construct(private IdentityAccess $access, private MembershipQueryStore $store) {}

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function directory(int $userId, string $operatorId, string $actorMembershipId, int $page, bool $technical = false): array
    {
        $actor = $this->actor($userId, $operatorId, $actorMembershipId, Capability::MembersManage, $page);

        return $this->store->directory($actor->operatorId, $actor->branchId, $page, $technical);
    }

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function history(int $userId, string $operatorId, string $actorMembershipId, string $membershipId, int $page, bool $technical = false): array
    {
        $actor = $this->actor($userId, $operatorId, $actorMembershipId, Capability::AuditView, $page);

        return $this->store->history($actor->operatorId, $actor->branchId, $membershipId, $page, $technical) ?? throw new AccessDenied;
    }

    private function actor(int $userId, string $operatorId, string $membershipId, Capability $capability, int $page): Membership
    {
        if ($page < 1 || $page > self::MAX_PAGE) {
            throw new InvalidArgumentException('Invalid page.');
        }
        $now = new DateTimeImmutable;
        $actor = $this->access->select($userId, $operatorId, $membershipId, $now);

        return $this->access->authorize($userId, $operatorId, $membershipId, $capability,
            new ResourceScope($operatorId, $actor->branchId), $now);
    }
}
