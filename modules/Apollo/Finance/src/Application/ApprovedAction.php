<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Identity\Contracts\AuthorizedActor;

/** Something that only happens when a second person approves it. */
interface ApprovedAction
{
    public function kind(): string;

    /**
     * What the second person reads before deciding.
     *
     * @throws FinanceNotFound
     * @throws FinanceConflict when the subject changed or does not admit the action
     */
    public function describe(string $operator, string $subjectId, int $subjectRevision): string;

    /**
     * Runs in the transaction of the decision. A conflict here leaves the request pending.
     *
     * @param  array<string, mixed>  $approval
     */
    public function execute(AuthorizedActor $actor, string $operationId, array $approval): void;
}
