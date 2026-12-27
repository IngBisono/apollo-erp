<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Identity\Contracts\AuthorizedActor;

/** Lets a counted day receive entries again when a second person approves it. The closing stays, and the day is counted again in another one. */
final readonly class CashReopening implements ApprovedAction
{
    public const KIND = 'cash_reopening';

    public const ENTITY = 'cash_closing';

    public function __construct(private FinanceOperations $operations, private CashClosingStore $store, private LastClosing $closings) {}

    public function kind(): string
    {
        return self::KIND;
    }

    public function describe(string $operator, string $subjectId, int $subjectRevision): string
    {
        [$box, $closing] = $this->closings->hold($operator, $subjectId, $subjectRevision);

        return sprintf('Reabrir la caja %s · %s · %s', $box->currency, $box->branchId, $closing['closing_date']);
    }

    public function execute(AuthorizedActor $actor, string $operationId, array $approval): void
    {
        [, $closing] = $this->closings->hold($actor->operatorId, $approval['subject_id'], $approval['subject_revision']);
        $this->store->reopen($actor->operatorId, $closing['id'], ['approval_id' => $approval['id'], 'reopened_by_user_id' => $actor->userId, 'reopened_at' => gmdate('c')]);
        $this->operations->record($actor, FinanceOperation::derived($operationId, self::ENTITY, 'reopened', $closing['id'], $closing['revision'], ['approval_id' => $approval['id']]),
            [$closing, $this->store->find($actor->operatorId, null, $closing['id']) ?? throw new FinanceConflict]);
    }
}
