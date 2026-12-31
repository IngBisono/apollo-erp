<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\AccountingMonth;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\FinanceClock;
use Apollo\Finance\Domain\SupplierInvoiceRequest;
use Apollo\Finance\Domain\SupplierPaymentDraft;
use Apollo\Finance\Domain\TreasuryBox;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Parties\Contracts\SupplierDirectory;
use InvalidArgumentException;

final readonly class SupplierPayments
{
    private const WRITE = ['finance.treasury'];

    public function __construct(
        private FinanceOperations $operations,
        private SupplierPaymentStore $store,
        private SupplierDirectory $suppliers,
        private SupplierSettlement $settlement,
        private Approvals $approvals,
        private ApprovalStore $requests,
        private TreasuryRecords $records,
        private EntryStore $entries,
        private PeriodStore $periods,
        private ExchangeRateStore $rates,
        private BoxStore $boxes,
        private FinanceClock $clock,
    ) {}

    public function register(string $operationId, SupplierPaymentDraft $draft): array
    {
        $operation = FinanceOperation::create($operationId, SupplierPaymentApproval::KIND, 'requested', [...$draft->fields(), 'allocations' => $draft->allocations]);

        return $this->operations->run($operation, self::WRITE, function (AuthorizedActor $actor) use ($operationId, $draft): array {
            $operator = $actor->operatorId;
            $box = $draft->box;
            TreasuryRecords::requireBranch($actor, $box->branchId);
            if ($draft->date->value > $this->clock->today()->value) {
                throw new InvalidArgumentException('Money cannot be paid in the future.');
            }
            $supplier = $this->suppliers->supplier($operator, $draft->supplierId) ?? throw new FinanceNotFound;
            $this->store->hold($operator, array_column($draft->allocations, 'invoice_id'), [$operationId]);
            $allocations = [];
            $crossBranch = false;
            foreach ($draft->allocations as $line) {
                [$invoice, $settled] = $this->settlement->check($operator, $actor->branchId, $actor->userId, $draft->supplierId, $box->currency, $draft->date, $line);
                $crossBranch = $crossBranch || $invoice['branch_id'] !== $box->branchId;
                $allocations[] = [...$line, 'settled_before' => $settled];
            }
            if (! $this->entries->hasBranch($operator, $box->branchId)) {
                throw new FinanceConflict('Unknown branch.');
            }
            if (! $this->periods->holdOpen($operator, AccountingMonth::of($draft->date)->value)) {
                throw new FinanceConflict('The month is not open.', FinanceConflict::PERIOD_NOT_OPEN);
            }
            $this->boxes->hold($operator, $box->branchId, $box->role);
            if ($draft->date->value <= $this->boxes->closedThrough($operator, $box->branchId, $box->role)) {
                throw new FinanceConflict('The cash day is closed.', FinanceConflict::CASH_DAY_CLOSED);
            }
            if ($box->currency !== EntryDraft::LOCAL_CURRENCY && $this->rates->approvedOn($operator, $draft->date->value) === null) {
                throw new FinanceConflict('Missing rate.', FinanceConflict::RATE_MISSING);
            }
            $approvalId = FinanceOperation::derived($operationId, 'approval', 'requested', $operationId, 1, [])->operationId;
            $this->store->propose($operator, ['id' => $operationId, ...$draft->fields(), 'supplier_name' => $supplier['name'] ?? throw new FinanceConflict,
                'cross_branch'                     => $crossBranch, 'approval_id' => $approvalId, 'registered_by_user_id' => $actor->userId, 'registered_at' => gmdate('c')], $allocations);
            $this->approvals->request($approvalId, SupplierPaymentApproval::KIND, $operationId, 1, 'Contabilizar el pago registrado y su distribución.', self::WRITE, operatorWide: false);
            $payment = $this->store->find($operator, null, $operationId) ?? throw new FinanceConflict;

            return [null, array_diff_key($payment, ['approval' => true, 'reversal' => true, 'allocations' => true])];
        }, operatorWide: false);
    }

    public function requestReversal(string $operationId, string $id, int $expectedRevision, string $reason): array
    {
        $actor = $this->operations->reader(self::WRITE);
        if ($this->store->find($actor->operatorId, $actor->branchId, $id) === null) {
            throw new FinanceNotFound;
        }

        return $this->approvals->request($operationId, SupplierPaymentReversal::KIND, $id, $expectedRevision, SupplierInvoiceRequest::reason($reason), self::WRITE, operatorWide: false);
    }

    public function list(array $filters, int $page): array
    {
        $actor = $this->records->reader($filters['branch_id'] ?? null);
        $result = $this->store->list($actor->operatorId, $actor->branchId, $filters, $page);

        return [...$result, 'data' => $this->records->named($result['data'], 'registered_by', ['approval', 'reversal'])];
    }

    public function find(string $id): array
    {
        $actor = $this->records->reader();
        $payment = $this->store->find($actor->operatorId, $actor->branchId, $id) ?? throw new FinanceNotFound;

        return $this->records->named([$payment], 'registered_by', ['approval', 'reversal'])[0];
    }

    /** No amounts or expected balance are needed to warn the person counting. */
    public function pendingCash(TreasuryBox $box, BusinessDate $through): bool
    {
        $actor = $this->records->reader($box->branchId);

        return $this->store->pendingCash($actor->operatorId, $box, $through->value);
    }

    /** The operator-wide approver can inspect the exact applications even after a rejection. */
    public function affected(string $id): array
    {
        $actor = $this->records->reader();
        TreasuryRecords::requireBranch($actor, null);
        $approval = $this->requests->find($actor->operatorId, $id);
        if (! in_array($approval['kind'] ?? null, [SupplierInvoiceVoid::KIND, SupplierPaymentReversal::KIND, SupplierApplicationRelease::KIND], true)) {
            throw new FinanceNotFound;
        }

        return $this->store->affected($actor->operatorId, $id);
    }
}
