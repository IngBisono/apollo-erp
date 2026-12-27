<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Finance\Domain\FinanceClock;
use Apollo\Finance\Domain\TreasuryBox;
use Apollo\Identity\Contracts\AuthorizedActor;

/** Compensates a deposit with another entry when a second person approves it. The deposit is never deleted. */
final readonly class DepositReversal implements ApprovedAction
{
    public const KIND = 'deposit_reversal';

    public const ENTITY = 'deposit';

    public function __construct(private FinanceOperations $operations, private DepositStore $store, private PostEntry $ledger, private FinanceClock $clock) {}

    public function kind(): string
    {
        return self::KIND;
    }

    public function describe(string $operator, string $subjectId, int $subjectRevision): string
    {
        $deposit = $this->current($operator, $subjectId, $subjectRevision);

        return sprintf('Reversar el depósito %s · %s %s · %s', $deposit['number'], $deposit['currency'], $deposit['amount'], $deposit['branch_id']);
    }

    public function execute(AuthorizedActor $actor, string $operationId, array $approval): void
    {
        $operator = $actor->operatorId;
        $id = $approval['subject_id'];
        $deposit = $this->current($operator, $id, $approval['subject_revision']);
        // As in a receipt, the day of the approval in America/Santo_Domingo, never earlier than the deposit.
        $date = $this->clock->today()->orLater($deposit['deposit_date']);
        $box = new TreasuryBox($deposit['branch_id'], 'cash', $deposit['currency']);
        $bank = new TreasuryBox($deposit['branch_id'], 'bank', $deposit['currency']);
        $entry = $this->ledger->reverse(FinanceOperation::derived($operationId, 'entry', 'posted', $id, 1, [])->operationId,
            new EntryDraft($box->role, $date, $box->currency, 'Reverso del depósito '.$deposit['number'],
                [EntryLine::debit($box->role, $deposit['amount'], $deposit['reference']), EntryLine::credit($bank->role, $deposit['amount'], $deposit['reference'])], $box->branchId),
            $deposit['entry_id'], 0);
        $this->store->reverse($operator, $id, ['approval_id' => $approval['id'], 'entry_id' => $entry['id'], 'reversal_date' => $date->value,
            'reversed_by_user_id'                            => $actor->userId, 'reversed_at' => gmdate('c')]);
        $this->operations->record($actor, FinanceOperation::derived($operationId, self::ENTITY, 'reversed', $id, $deposit['revision'], ['approval_id' => $approval['id']]),
            [$deposit, $this->store->find($operator, null, $id) ?? throw new FinanceConflict]);
    }

    private function current(string $operator, string $id, int $revision): array
    {
        $deposit = $this->store->find($operator, null, $id) ?? throw new FinanceNotFound;

        return $deposit['status'] === 'registered' && $deposit['revision'] === $revision ? $deposit : throw new FinanceConflict('The deposit is already reversed.');
    }
}
