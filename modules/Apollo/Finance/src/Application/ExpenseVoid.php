<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Finance\Domain\ExpenseDraft;
use Apollo\Finance\Domain\FinanceClock;
use Apollo\Finance\Domain\TreasuryBox;
use Apollo\Identity\Contracts\AuthorizedActor;

/** Voids an expense with a compensating entry when a second person approves it, returning money to the box and freeing the receipt number. */
final readonly class ExpenseVoid implements ApprovedAction
{
    public const KIND = 'expense_void';

    public const ENTITY = 'expense';

    public function __construct(private FinanceOperations $operations, private ExpenseStore $store, private PostEntry $ledger, private FinanceClock $clock) {}

    public function kind(): string
    {
        return self::KIND;
    }

    public function describe(string $operator, string $subjectId, int $subjectRevision): string
    {
        $expense = $this->current($operator, $subjectId, $subjectRevision);

        return sprintf(
            'Anular el gasto %s · %s %s · %s',
            $expense['number'],
            $expense['currency'],
            $expense['amount'],
            $expense['branch_id'],
        );
    }

    public function execute(AuthorizedActor $actor, string $operationId, array $approval): void
    {
        $operator = $actor->operatorId;
        $id = $approval['subject_id'];
        $expense = $this->current($operator, $id, $approval['subject_revision']);
        // Day of the approval in America/Santo_Domingo, never earlier than the expense itself.
        $date = $this->clock->today()->orLater($expense['expense_date']);
        $box = new TreasuryBox($expense['branch_id'], $expense['method'], $expense['currency']);
        $accountRole = 'expense_'.$expense['category'];
        $categoryLabel = ExpenseDraft::CATEGORY_LABELS[$expense['category']];
        $entry = $this->ledger->reverse(
            FinanceOperation::derived($operationId, 'entry', 'posted', $id, 1, [])->operationId,
            new EntryDraft($box->role, $date, $box->currency, mb_substr('Anulación del gasto '.$expense['number'].' · '.$categoryLabel, 0, 200), [
                EntryLine::debit($box->role, $expense['amount'], mb_substr('Anulación '.$expense['number'], 0, 200)),
                EntryLine::credit($accountRole, $expense['amount'], mb_substr($expense['recipient'], 0, 200)),
            ], $box->branchId),
            $expense['entry_id'],
            0,
        );
        $this->store->void($operator, $id, [
            'approval_id'       => $approval['id'],
            'entry_id'          => $entry['id'],
            'void_date'         => $date->value,
            'voided_by_user_id' => $actor->userId,
            'voided_at'         => gmdate('c'),
        ]);
        $this->operations->record(
            $actor,
            FinanceOperation::derived($operationId, self::ENTITY, 'voided', $id, $expense['revision'], ['approval_id' => $approval['id']]),
            [$expense, $this->store->find($operator, null, $id) ?? throw new FinanceConflict],
        );
    }

    private function current(string $operator, string $id, int $revision): array
    {
        $expense = $this->store->find($operator, null, $id) ?? throw new FinanceNotFound;

        return $expense['status'] === 'registered' && $expense['revision'] === $revision ? $expense : throw new FinanceConflict('The expense is already voided.');
    }
}
