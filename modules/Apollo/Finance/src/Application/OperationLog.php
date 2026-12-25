<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Identity\Contracts\AuthorizedActor;

/** Append-only log of every finance command. It is also the source of idempotent answers and of the history. */
interface OperationLog
{
    public const PAGE_SIZE = 25;

    public const MAX_PAGE = 1000;

    /** Serializes the retries of one operation inside a transaction shared with the ledger. */
    public function atomic(string $operator, string $operationId, callable $work): array;

    /** @return ?array{actor_user_id: int, actor_membership_id: string, fingerprint: string, after: array<string, mixed>} */
    public function previous(string $operator, string $operationId): ?array;

    /** @param array<string, mixed> $after */
    public function record(AuthorizedActor $actor, FinanceOperation $operation, ?array $before, array $after): void;

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function history(string $operator, string $entity, string $entityId, int $page): array;
}
