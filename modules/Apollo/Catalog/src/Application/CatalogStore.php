<?php

declare(strict_types=1);

namespace Apollo\Catalog\Application;

use Apollo\Catalog\Domain\CatalogResource;
use Apollo\Catalog\Domain\ZoneAssignment;
use Apollo\Identity\Contracts\AuthorizedActor;
use DateTimeImmutable;

interface CatalogStore
{
    /** @param callable(): array<string, mixed> $operation */
    public function atomic(string $operatorId, callable $operation): array;

    public function find(CatalogResource $resource, string $operatorId, string $id): ?array;

    public function list(CatalogResource $resource, string $operatorId, array $filters, int $page, string $today): array;

    public function history(CatalogResource $resource, string $operatorId, string $id, int $page): array;

    public function previous(string $operatorId, string $operationId): ?array;

    public function duplicate(CatalogResource $resource, string $operatorId, string $id, array $details): ?string;

    public function save(CatalogResource $resource, string $operatorId, string $id, int $revision, array $details): void;

    public function assign(string $operatorId, string $id, ZoneAssignment $assignment, bool $closePrevious): void;

    public function audit(AuthorizedActor $actor, CatalogCommand $command, ?array $before, array $after, DateTimeImmutable $now): void;
}
