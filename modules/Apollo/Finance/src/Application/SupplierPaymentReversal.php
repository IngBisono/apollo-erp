<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Finance\Domain\FinanceClock;
use Apollo\Identity\Contracts\AuthorizedActor;

final readonly class SupplierPaymentReversal implements ApprovedAction
{
    public const KIND = 'supplier_payment_reversal';

    public function __construct(private FinanceOperations $operations, private SupplierPaymentStore $store, private SupplierSettlement $settlement,
        private PostEntry $ledger, private FinanceClock $clock) {}

    public function kind(): string
    {
        return self::KIND;
    }

    public function describe(string $operator, string $subjectId, int $subjectRevision): string
    {
        $lines = $this->settlement->holdForRelease($operator, null, $subjectId);
        $payment = $this->current($operator, $subjectId, $subjectRevision);

        return sprintf('Reversar pago %s · %s %s · retirar %d aplicaciones', $payment['entry_number'], $payment['currency'], $payment['amount'], count($lines));
    }

    public function execute(AuthorizedActor $actor, string $operationId, array $approval): void
    {
        $operator = $actor->operatorId;
        $id = $approval['subject_id'];
        $date = $this->clock->today();
        $this->settlement->release($actor, $operationId, $approval, $date);
        $payment = $this->current($operator, $id, $approval['subject_revision']);
        $box = SupplierPaymentApproval::box($payment);
        $name = mb_substr($payment['supplier']['name'], 0, 180);
        $entry = $this->ledger->reverse(FinanceOperation::derived($operationId, 'entry', 'posted', $id, 1, [])->operationId,
            new EntryDraft($box->role, $date->orLater($payment['payment_date']), $box->currency, 'Reverso del pago '.$payment['entry_number'], [
                EntryLine::debit($box->role, $payment['amount'], $payment['reference'] ?? $name), EntryLine::credit(SupplierSettlement::ADVANCES, $payment['amount'], $name),
            ], $box->branchId), $payment['entry_id'], 0);
        $this->store->reverse($operator, $id, ['entry_id' => $entry['id'], 'approval_id' => $approval['id'], 'reversed_by_user_id' => $actor->userId, 'reversed_at' => gmdate('c')]);
        $this->operations->record($actor, FinanceOperation::derived($operationId, SupplierPaymentApproval::KIND, 'reversed', $id, $payment['revision'], ['approval_id' => $approval['id']]),
            [$payment, $this->store->find($operator, null, $id) ?? throw new FinanceConflict]);
    }

    private function current(string $operator, string $id, int $revision): array
    {
        $payment = $this->store->find($operator, null, $id) ?? throw new FinanceNotFound;

        return $payment['status'] === 'posted' && $payment['revision'] === $revision ? $payment : throw new FinanceConflict;
    }
}
