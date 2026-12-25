<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\DepositDraft;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Finance\Domain\FinanceClock;
use Apollo\Identity\Contracts\AuthorizedActor;
use InvalidArgumentException;

/** Cash taken to the bank of the same branch, in one entry and never more than what the box had. */
final readonly class Deposits
{
    private const WRITE = ['finance.treasury'];

    public function __construct(
        private FinanceOperations $operations,
        private DepositStore $store,
        private BoxStore $boxes,
        private PostEntry $ledger,
        private Approvals $approvals,
        private TreasuryRecords $records,
        private FinanceClock $clock,
    ) {}

    public function register(string $operationId, DepositDraft $draft): array
    {
        return $this->operations->run(FinanceOperation::create($operationId, DepositReversal::ENTITY, 'registered', $draft->fields()), self::WRITE,
            function (AuthorizedActor $actor) use ($operationId, $draft): array {
                $box = $draft->box;
                TreasuryRecords::requireBranch($actor, $box->branchId);
                if ($draft->date->value > $this->clock->today()->value) {
                    throw new InvalidArgumentException('Money cannot be deposited in the future.');
                }
                $entry = $this->ledger->post(FinanceOperation::derived($operationId, 'entry', 'posted', $operationId, 1, [])->operationId,
                    new EntryDraft($box->role, $draft->date, $box->currency, 'Depósito de caja al banco', [
                        EntryLine::debit($draft->bank->role, $draft->amount, $draft->reference), EntryLine::credit($box->role, $draft->amount, $draft->reference),
                    ], $box->branchId));
                // Posting holds the box until the end, so two deposits cannot take the same money.
                if (Cents::signed($this->boxes->lowest($actor->operatorId, $box->branchId, $box->role, $draft->date->value)) < 0) {
                    throw new FinanceConflict('The cash box did not have that amount.', FinanceConflict::CASH_INSUFFICIENT);
                }
                $this->store->save($actor->operatorId, ['id' => $operationId, 'entry_id' => $entry['id'], ...$draft->fields(),
                    'registered_by_user_id'                  => $actor->userId, 'registered_at' => gmdate('c')]);

                // A new one has no reversal: only the detail talks about it.
                return [null, array_diff_key($this->store->find($actor->operatorId, null, $operationId) ?? throw new FinanceConflict, ['reversal' => true])];
            }, operatorWide: false);
    }

    /** Only asks for it: another person decides. */
    public function requestReversal(string $operationId, string $id, int $expectedRevision, string $reason): array
    {
        $actor = $this->operations->reader(self::WRITE);
        if ($this->store->find($actor->operatorId, $actor->branchId, $id) === null) {
            throw new FinanceNotFound;
        }

        return $this->approvals->request($operationId, DepositReversal::KIND, $id, $expectedRevision, $reason, self::WRITE, operatorWide: false);
    }

    public function list(array $filters, int $page): array
    {
        $actor = $this->records->reader($filters['branch_id'] ?? null);
        $result = $this->store->list($actor->operatorId, $actor->branchId, $filters, $page);

        return [...$result, 'data' => $this->records->named($result['data'], 'registered_by', ['reversal'])];
    }

    public function find(string $id): array
    {
        $actor = $this->records->reader();

        return $this->records->named([$this->store->find($actor->operatorId, $actor->branchId, $id) ?? throw new FinanceNotFound], 'registered_by', ['reversal'])[0];
    }
}
