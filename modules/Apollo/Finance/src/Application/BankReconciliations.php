<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\BankStatement;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\FinanceClock;
use Apollo\Finance\Domain\TreasuryBox;
use Apollo\Identity\Contracts\AuthorizedActor;
use InvalidArgumentException;

/**
 * Compares the ledger of a bank with its statement by hand: somebody marks the movements that appear in it and notes what
 * the ledger does not have. Nothing here posts an entry, and it only closes when nothing is left to explain.
 */
final readonly class BankReconciliations
{
    private const WRITE = ['finance.treasury'];

    private const ENTITY = BankReopening::ENTITY;

    public function __construct(
        private FinanceOperations $operations,
        private BankReconciliationStore $store,
        private BoxStore $boxes,
        private EntryStore $entries,
        private Approvals $approvals,
        private TreasuryRecords $records,
        private FinanceClock $clock,
    ) {}

    public function open(string $operationId, TreasuryBox $bank, BankStatement $statement): array
    {
        $intent = ['branch_id' => $bank->branchId, 'currency' => $bank->currency, 'statement_date' => $statement->date->value, 'statement_balance' => $statement->balance];

        return $this->operations->run(FinanceOperation::create($operationId, self::ENTITY, 'opened', $intent), self::WRITE, function (AuthorizedActor $actor) use ($operationId, $bank, $statement): array {
            TreasuryRecords::requireBranch($actor, $bank->branchId);
            if (! $this->entries->hasBranch($actor->operatorId, $bank->branchId)) {
                throw new FinanceConflict('The branch is not provisioned.');
            }
            $this->boxes->hold($actor->operatorId, $bank->branchId, $bank->role);
            $last = $this->requireNext($actor->operatorId, $bank, $statement->date);
            // What was noted and nobody has posted since is still in the bank and not in the ledger.
            $this->store->open($actor->operatorId, $bank, ['id' => $operationId, 'statement_date' => $statement->date->value, 'statement_balance' => $statement->balance,
                'items'                                         => $last['items'] ?? [], 'opened_by_user_id' => $actor->userId, 'opened_at' => gmdate('c')]);

            return [null, $this->result($actor, $operationId)];
        }, operatorWide: false);
    }

    /**
     * @param  array{statement_date?: string, statement_balance?: string, items?: list<array{amount: string, reason: string}>}  $changes
     * @param  list<string>  $mark
     * @param  list<string>  $unmark
     */
    public function revise(string $operationId, string $id, int $expectedRevision, array $changes, array $mark, array $unmark): array
    {
        if ($changes === [] && $mark === [] && $unmark === []) {
            throw new InvalidArgumentException('Nothing to change.');
        }

        return $this->operations->run(new FinanceOperation($operationId, self::ENTITY, 'revised', $id, $expectedRevision, [...$changes, 'mark' => $mark, 'unmark' => $unmark]), self::WRITE,
            function (AuthorizedActor $actor) use ($id, $expectedRevision, $changes, $mark, $unmark): array {
                [$bank, $before] = $this->hold($actor, $id, $expectedRevision, 'open');
                $statement = new BankStatement(BusinessDate::on($changes['statement_date'] ?? $before['statement_date']), $changes['statement_balance'] ?? $before['statement_balance'], $changes['items'] ?? $before['items']);
                $this->requireNext($actor->operatorId, $bank, $statement->date);
                $marked = array_values(array_unique([...array_diff($this->store->marked($actor->operatorId, $id), $unmark), ...$mark]));
                if ($this->store->available($actor->operatorId, $bank, $statement->date->value, $marked) !== count($marked)) {
                    throw new FinanceConflict('A movement is of another bank, later than the statement or already reconciled.');
                }
                $this->store->revise($actor->operatorId, $id, $expectedRevision, ['statement_date' => $statement->date->value, 'statement_balance' => $statement->balance, 'items' => $statement->items, 'entry_ids' => $marked]);

                return [$before, $this->result($actor, $id)];
            }, operatorWide: false);
    }

    public function close(string $operationId, string $id, int $expectedRevision): array
    {
        return $this->operations->run(new FinanceOperation($operationId, self::ENTITY, 'closed', $id, $expectedRevision), self::WRITE, function (AuthorizedActor $actor) use ($id, $expectedRevision): array {
            [$bank, $before] = $this->hold($actor, $id, $expectedRevision, 'open');
            $this->requireNext($actor->operatorId, $bank, BusinessDate::on($before['statement_date']));
            if ($before['unexplained_amount'] !== '0.00') {
                throw new FinanceConflict('There is a difference without explanation.', FinanceConflict::NOT_RECONCILED);
            }
            $this->store->close($actor->operatorId, $id, $expectedRevision, $actor->userId, gmdate('c'));

            return [$before, $this->result($actor, $id)];
        }, operatorWide: false);
    }

    /** Leaves an open one without effect, and its bank free for another. */
    public function discard(string $operationId, string $id, int $expectedRevision): array
    {
        return $this->operations->run(new FinanceOperation($operationId, self::ENTITY, 'discarded', $id, $expectedRevision), self::WRITE, function (AuthorizedActor $actor) use ($id, $expectedRevision): array {
            [, $before] = $this->hold($actor, $id, $expectedRevision, 'open');
            $this->store->discard($actor->operatorId, $id, $expectedRevision);

            return [$before, $this->result($actor, $id)];
        }, operatorWide: false);
    }

    /** Only asks for it: another person decides. */
    public function requestReopening(string $operationId, string $id, int $expectedRevision, string $reason): array
    {
        $actor = $this->operations->reader(self::WRITE);
        if ($this->store->find($actor->operatorId, $actor->branchId, $id) === null) {
            throw new FinanceNotFound;
        }

        return $this->approvals->request($operationId, BankReopening::KIND, $id, $expectedRevision, $reason, self::WRITE, operatorWide: false);
    }

    public function list(array $filters, int $page): array
    {
        $actor = $this->records->reader($filters['branch_id'] ?? null);
        $result = $this->store->list($actor->operatorId, $actor->branchId, $filters, $page);

        return [...$result, 'data' => $this->named($result['data'])];
    }

    public function find(string $id): array
    {
        $actor = $this->records->reader();

        return $this->named([$this->store->find($actor->operatorId, $actor->branchId, $id) ?? throw new FinanceNotFound])[0];
    }

    public function movements(string $id, string $state, int $page): array
    {
        $actor = $this->records->reader();
        if ($this->store->find($actor->operatorId, $actor->branchId, $id) === null) {
            throw new FinanceNotFound;
        }

        return $this->store->movements($actor->operatorId, $id, $state, $page);
    }

    /** @return array{TreasuryBox, array<string, mixed>} The bank stops moving until the end, so the figures are the ones that are saved. */
    private function hold(AuthorizedActor $actor, string $id, int $revision, string $status): array
    {
        $found = $this->store->find($actor->operatorId, $actor->branchId, $id) ?? throw new FinanceNotFound;
        $bank = new TreasuryBox($found['branch_id'], 'bank', $found['currency']);
        $this->boxes->hold($actor->operatorId, $bank->branchId, $bank->role);
        $current = $this->result($actor, $id);
        if ($current['status'] !== $status || $current['revision'] !== $revision) {
            throw new FinanceConflict('The reconciliation has changed.');
        }

        return [$bank, $current];
    }

    /** @return ?array<string, mixed> The last closed one, which must be of an earlier statement. */
    private function requireNext(string $operator, TreasuryBox $bank, BusinessDate $date): ?array
    {
        if ($date->value > $this->clock->today()->value) {
            throw new InvalidArgumentException('The statement cannot be of the future.');
        }
        $last = $this->store->last($operator, $bank);
        if ($last !== null && $date->value <= $last['statement_date']) {
            throw new FinanceConflict('A later statement is already reconciled.');
        }

        return $last;
    }

    /** Without the request to reopen it: only the detail talks about it. */
    private function result(AuthorizedActor $actor, string $id): array
    {
        return array_diff_key($this->store->find($actor->operatorId, null, $id) ?? throw new FinanceNotFound, ['reopening' => true]);
    }

    /** @param list<array<string, mixed>> $rows @return list<array<string, mixed>> */
    private function named(array $rows): array
    {
        return $this->records->named($this->records->named($rows, 'closed_by', []), 'opened_by', ['reopening']);
    }
}
