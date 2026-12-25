<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\CashCount;
use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\FinanceClock;
use Apollo\Identity\Contracts\AuthorizedActor;
use InvalidArgumentException;

/**
 * The count of a cash box at the end of a day. The first one always counts, right or wrong: what the ledger expects is only
 * told once it is saved, and from then on nothing enters that day or an earlier one.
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
                $this->store->save($operator, ['id' => $operationId, ...$count->fields(), 'expected_amount' => $expected, 'difference_amount' => Cents::format($count->difference($expected)),
                    'closed_by_user_id'             => $actor->userId, 'closed_at' => gmdate('c')]);

                // Only the detail talks about what waits for a second person.
                return [null, array_diff_key($this->store->find($operator, null, $operationId) ?? throw new FinanceConflict, ['adjustment' => true, 'reopening' => true])];
            }, operatorWide: false);
    }

    /** Says why the count does not match and asks a second person to post the difference. */
    public function requestAdjustment(string $operationId, string $id, int $expectedRevision, string $reason): array
    {
        return $this->ask(CashDifference::KIND, $operationId, $id, $expectedRevision, $reason);
    }

    /** Only asks for it: another person decides. */
    public function requestReopening(string $operationId, string $id, int $expectedRevision, string $reason): array
    {
        return $this->ask(CashReopening::KIND, $operationId, $id, $expectedRevision, $reason);
    }

    private function ask(string $kind, string $operationId, string $id, int $expectedRevision, string $reason): array
    {
        $actor = $this->operations->reader(self::WRITE);
        if ($this->store->find($actor->operatorId, $actor->branchId, $id) === null) {
            throw new FinanceNotFound;
        }

        return $this->approvals->request($operationId, $kind, $id, $expectedRevision, $reason, self::WRITE, operatorWide: false);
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
