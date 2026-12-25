<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Identity\Contracts\AuthorizedActor;

interface ApprovalStore
{
    public function find(string $operator, string $id): ?array;

    /** @param array{status?: string} $filters */
    public function list(string $operator, array $filters, int $page): array;

    /** @throws FinanceConflict when the subject already has a pending request */
    public function request(AuthorizedActor $actor, string $id, string $kind, string $subjectId, int $subjectRevision, string $subject, string $reason): array;

    /** @throws FinanceConflict when somebody decided first */
    public function decide(AuthorizedActor $actor, string $id, int $expectedRevision, string $status): array;
}
