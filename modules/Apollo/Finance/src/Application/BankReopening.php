<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\TreasuryBox;
use Apollo\Identity\Contracts\AuthorizedActor;

/** Opens the last closed reconciliation of a bank again when a second person approves it. The log keeps how it was closed. */
final readonly class BankReopening implements ApprovedAction
{
    public const KIND = 'bank_reopening';

    public const ENTITY = 'bank_reconciliation';

    public function __construct(private FinanceOperations $operations, private BankReconciliationStore $store, private BoxStore $boxes) {}

    public function kind(): string
    {
        return self::KIND;
    }

    public function describe(string $operator, string $subjectId, int $subjectRevision): string
    {
        $closed = $this->last($operator, $subjectId, $subjectRevision);

        return sprintf('Reabrir la conciliación del banco %s · %s · %s', $closed['currency'], $closed['branch_id'], $closed['statement_date']);
    }

    public function execute(AuthorizedActor $actor, string $operationId, array $approval): void
    {
        $operator = $actor->operatorId;
        $closed = $this->last($operator, $approval['subject_id'], $approval['subject_revision']);
        $this->store->reopen($operator, $closed['id'], $closed['revision']);
        $this->operations->record($actor, FinanceOperation::derived($operationId, self::ENTITY, 'reopened', $closed['id'], $closed['revision'], ['approval_id' => $approval['id']]),
            [$closed, $this->store->find($operator, null, $closed['id']) ?? throw new FinanceConflict]);
    }

    private function last(string $operator, string $id, int $revision): array
    {
        $found = $this->store->find($operator, null, $id) ?? throw new FinanceNotFound;
        $bank = new TreasuryBox($found['branch_id'], 'bank', $found['currency']);
        $this->boxes->hold($operator, $bank->branchId, $bank->role);
        $last = $this->store->last($operator, $bank);

        return $last !== null && $last['id'] === $id && $last['revision'] === $revision ? $last : throw new FinanceConflict('It is not the last closed reconciliation of its bank.');
    }
}
