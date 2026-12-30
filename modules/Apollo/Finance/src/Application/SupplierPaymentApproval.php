<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Finance\Domain\FinanceClock;
use Apollo\Finance\Domain\TreasuryBox;
use Apollo\Identity\Contracts\AuthorizedActor;

final readonly class SupplierPaymentApproval implements ApprovedAction
{
    public const KIND = 'supplier_payment';

    public function __construct(private FinanceOperations $operations, private SupplierPaymentStore $store, private SupplierSettlement $settlement,
        private PostEntry $ledger, private BoxStore $boxes, private FinanceClock $clock) {}

    public function kind(): string
    {
        return self::KIND;
    }

    public function describe(string $operator, string $subjectId, int $subjectRevision): string
    {
        $payment = $this->store->find($operator, null, $subjectId) ?? throw new FinanceNotFound;
        if ($payment['status'] !== 'pending' || $payment['revision'] !== $subjectRevision || $payment['approval'] !== null) {
            throw new FinanceConflict;
        }

        return sprintf('Pago a %s · %s %s · %s · %d facturas', mb_substr($payment['supplier']['name'], 0, 70), $payment['currency'],
            $payment['amount'], $payment['payment_date'], count($payment['allocations']));
    }

    public function execute(AuthorizedActor $actor, string $operationId, array $approval): void
    {
        $operator = $actor->operatorId;
        $id = $approval['subject_id'];
        $proposal = $this->store->find($operator, null, $id) ?? throw new FinanceNotFound;
        $this->store->hold($operator, array_column($proposal['allocations'], 'invoice_id'), [$id]);
        $payment = $this->store->find($operator, null, $id) ?? throw new FinanceConflict;
        $date = BusinessDate::on($payment['payment_date']);
        if ($payment['status'] !== 'pending' || $payment['approval_id'] !== $approval['id'] || $payment['revision'] !== $approval['subject_revision']
            || $date->value > $this->clock->today()->value) {
            throw new FinanceConflict;
        }
        $invoices = [];
        foreach ($payment['allocations'] as $line) {
            [$invoices[]] = $this->settlement->check($operator, null, $payment['registered_by_user_id'], $payment['supplier']['id'], $payment['currency'], $date, $line);
        }
        $box = self::box($payment);
        $amount = $payment['amount'];
        $name = mb_substr($payment['supplier']['name'], 0, 180);
        $entry = $this->ledger->post(FinanceOperation::derived($operationId, 'entry', 'posted', $id, 1, [])->operationId,
            new EntryDraft($box->role, $date, $box->currency, 'Pago a '.$name, [
                EntryLine::debit(SupplierSettlement::ADVANCES, $amount, $name), EntryLine::credit($box->role, $amount, $payment['reference'] ?? $name),
            ], $box->branchId));
        if ($box->type === 'cash' && Cents::signed($this->boxes->lowest($operator, $box->branchId, $box->role, $date->value)) < 0) {
            throw new FinanceConflict('The cash box did not have that amount.', FinanceConflict::CASH_INSUFFICIENT);
        }
        $this->store->post($operator, $id, ['entry_id' => $entry['id'], 'approval_id' => $approval['id'], 'posted_by_user_id' => $actor->userId, 'posted_at' => gmdate('c')]);
        foreach ($invoices as $index => $invoice) {
            $this->settlement->move($actor, $operationId, $approval['id'], [...$payment, 'entry_id' => $entry['id']], $invoice, $payment['allocations'][$index]['amount'], $date);
        }
        $this->operations->record($actor, FinanceOperation::derived($operationId, self::KIND, 'posted', $id, 1, ['approval_id' => $approval['id']]),
            [$proposal, $this->store->find($operator, null, $id) ?? throw new FinanceConflict]);
    }

    public static function box(array $payment): TreasuryBox
    {
        return new TreasuryBox($payment['branch_id'], $payment['method'] === 'cash' ? 'cash' : 'bank', $payment['currency']);
    }
}
