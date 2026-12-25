<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\CashCount;
use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\FinanceClock;
use Apollo\Identity\Contracts\AuthorizedActor;
use InvalidArgumentException;

/**
 * The count of a cash box at the end of a day. What the ledger expects is only told once the count is saved, and from
 * then on nothing enters that day or an earlier one.
 */
final readonly class CashClosings
{
    private const WRITE = ['finance.treasury'];

    public function __construct(
        private FinanceOperations $operations,
        private CashClosingStore $store,
        private BoxStore $boxes,
        private EntryStore $entries,
        private Approvals $approvals,
        private TreasuryRecords $records,
        private FinanceClock $clock,
    ) {}

    public function close(string $operationId, CashCount $count): array
    {
        return $this->operations->run(FinanceOperation::create($operationId, CashReopening::ENTITY, 'closed', $count->fields()), self::WRITE,
            function (AuthorizedActor $actor) use ($operationId, $count): array {
                $operator = $actor->operatorId;
                $box = $count->box;
                TreasuryRecords::requireBranch($actor, $box->branchId);
                if ($count->date->value > $this->clock->today()->value) {
                    throw new InvalidArgumentException('A day that has not come cannot be closed.');
                }
                if (! $this->entries->hasBranch($operator, $box->branchId)) {
                    throw new FinanceConflict('The branch is not provisioned.');
                }
                $this->boxes->hold($operator, $box->branchId, $box->role);
                if ($count->date->value <= $this->boxes->closedThrough($operator, $box->branchId, $box->role)) {
                    throw new FinanceConflict('The cash box is already closed on that day.', FinanceConflict::CASH_DAY_CLOSED);
                }
                $expected = $this->boxes->balance($operator, $box->branchId, $box->role, $count->date->value);
                $difference = $count->difference($expected);
                if ($difference !== 0 && $count->reason === null) {
                    // It does not say how much: whoever counts has not seen what the ledger expects.
                    throw new FinanceConflict('The count does not match the ledger.', FinanceConflict::REASON_REQUIRED);
                }
                $this->store->save($operator, ['id' => $operationId, ...$count->fields(), 'expected_amount' => $expected, 'difference_amount' => Cents::format($difference),
                    'closed_by_user_id'             => $actor->userId, 'closed_at' => gmdate('c')]);
                if ($difference !== 0) {
                    $this->approvals->request(FinanceOperation::derived($operationId, 'approval', 'requested', $operationId, 1, [])->operationId, CashDifference::KIND, $operationId, 1,
                        (string) $count->reason, self::WRITE, operatorWide: false);
                }

                // Only the detail talks about what waits for a second person.
                return [null, array_diff_key($this->store->find($operator, null, $operationId) ?? throw new FinanceConflict, ['adjustment' => true, 'reopening' => true])];
            }, operatorWide: false);
    }

    /** Only asks for it: another person decides. */
    public function requestReopening(string $operationId, string $id, int $expectedRevision, string $reason): array
    {
        $actor = $this->operations->reader(self::WRITE);
        if ($this->store->find($actor->operatorId, $actor->branchId, $id) === null) {
            throw new FinanceNotFound;
        }

        return $this->approvals->request($operationId, CashReopening::KIND, $id, $expectedRevision, $reason, self::WRITE, operatorWide: false);
    }

    public function list(array $filters, int $page): array
    {
        $actor = $this->records->reader($filters['branch_id'] ?? null);
        $result = $this->store->list($actor->operatorId, $actor->branchId, $filters, $page);

        return [...$result, 'data' => $this->records->named($result['data'], 'closed_by', ['adjustment', 'reopening'])];
    }

    public function find(string $id): array
    {
        $actor = $this->records->reader();

        return $this->records->named([$this->store->find($actor->operatorId, $actor->branchId, $id) ?? throw new FinanceNotFound], 'closed_by', ['adjustment', 'reopening'])[0];
    }
}
