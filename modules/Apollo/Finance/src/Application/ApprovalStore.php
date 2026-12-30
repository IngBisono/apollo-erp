<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Identity\Contracts\AuthorizedActor;

interface ApprovalStore
{
    public function find(string $operator, string $id): ?array;

    /**
     * A member limited to one branch does not see the credit notes, receipts, applications, deposits, cash closings, bank reconciliations and supplier invoices and payments of the others.
     *
     * @param  array{status?: string}  $filters
     */
    public function list(string $operator, ?string $branchId, array $filters, int $page): array;

    /** @throws FinanceConflict when the subject already has a pending request */
    public function request(AuthorizedActor $actor, string $id, string $kind, string $subjectId, int $subjectRevision, string $subject, string $reason): array;

    /** @throws FinanceConflict when somebody decided first */
    public function decide(AuthorizedActor $actor, string $id, int $expectedRevision, string $status): array;
}
