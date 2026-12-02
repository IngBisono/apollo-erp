<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

interface MembershipQueryStore
{
    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function directory(string $operatorId, ?string $branchId, int $page, bool $technical = false): array;

    /** Null covers both unknown IDs and resources outside the authorized scope.
     * @return array{data: list<array<string, mixed>>, page: int, has_more: bool}|null
     */
    public function history(string $operatorId, ?string $branchId, string $membershipId, int $page, bool $technical = false): ?array;
}
