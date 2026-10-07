<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

use Apollo\Identity\Domain\Capability;
use Apollo\Identity\Domain\ResourceScope;
use DateTimeImmutable;
use InvalidArgumentException;

final readonly class SecurityEventQueries
{
    public const PAGE_SIZE = 25;

    public const MAX_PAGE = 1000;

    public function __construct(private IdentityAccess $access, private SecurityEventQueryStore $store) {}

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function read(int $userId, string $operatorId, string $membershipId, int $page): array
    {
        if ($page < 1 || $page > self::MAX_PAGE) {
            throw new InvalidArgumentException('Invalid page.');
        }
        // Credential events concern the account, not its current branch assignments.
        $actor = $this->access->authorize($userId, $operatorId, $membershipId, Capability::AuditView,
            new ResourceScope($operatorId), new DateTimeImmutable);

        return $this->store->events($actor->operatorId, $page);
    }
}
