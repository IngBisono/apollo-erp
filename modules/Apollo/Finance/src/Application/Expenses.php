<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Finance\Domain\ExpenseDraft;
use Apollo\Finance\Domain\FinanceClock;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Reservations\Contracts\BillableServices;
use InvalidArgumentException;

/** Branch expenses paid immediately from cash or bank. Never edited: errors are corrected by voiding with a second person. */
final readonly class Expenses
{
    private const WRITE = ['finance.treasury'];

    public function __construct(
        private FinanceOperations $operations,
        private ExpenseStore $store,
        private BoxStore $boxes,
        private PostEntry $ledger,
        private Approvals $approvals,
        private TreasuryRecords $records,
        private BillableServices $services,
        private FinanceClock $clock,
    ) {}

    public function register(string $operationId, ExpenseDraft $draft): array
    {
        return $this->operations->run(FinanceOperation::create($operationId, ExpenseVoid::ENTITY, 'registered', $draft->fields()), self::WRITE,
            function (AuthorizedActor $actor) use ($operationId, $draft): array {
                $box = $draft->box;
                TreasuryRecords::requireBranch($actor, $box->branchId);
                if ($draft->date->value > $this->clock->today()->value) {
                    throw new InvalidArgumentException('Money cannot be spent in the future.');
                }
                $reservationCode = null;
                if ($draft->reservationId !== null) {
                    $reservation = $this->services->customer($actor->operatorId, $actor->branchId, $draft->reservationId) ?? throw new FinanceNotFound;
                    $reservationCode = $reservation['reservation_code'];
                }
                $debitLabel = mb_substr($reservationCode === null ? $draft->recipient : $draft->recipient.' · '.$reservationCode, 0, 200);
                $entry = $this->ledger->post(
                    FinanceOperation::derived($operationId, 'entry', 'posted', $operationId, 1, [])->operationId,
                    new EntryDraft($box->role, $draft->date, $box->currency, $draft->entryDescription(), [
                        EntryLine::debit($draft->accountRole(), $draft->amount, $debitLabel),
                        EntryLine::credit($box->role, $draft->amount, $draft->boxLabel()),
                    ], $box->branchId),
                );
                if ($box->type === 'cash' && Cents::signed($this->boxes->lowest($actor->operatorId, $box->branchId, $box->role, $draft->date->value)) < 0) {
                    throw new FinanceConflict('The cash box did not have that amount.', FinanceConflict::CASH_INSUFFICIENT);
                }
                $this->store->save($actor->operatorId, [
                    'id'       => $operationId,
                    'entry_id' => $entry['id'],
                    ...$draft->fields(),
                    'reservation_code'      => $reservationCode,
                    'registered_by_user_id' => $actor->userId,
                    'registered_at'         => gmdate('c'),
                ]);

                // A new expense has no void request: only the list and detail expose it.
                return [null, array_diff_key($this->store->find($actor->operatorId, null, $operationId) ?? throw new FinanceConflict, ['void' => true])];
            }, operatorWide: false);
    }

    /** @return array{reservation_id: string, reservation_code: string, holder_name: string, branch_id: ?string} */
    public function reservation(string $code): array
    {
        $actor = $this->operations->reader(self::WRITE);

        return $this->services->reservation($actor->operatorId, $actor->branchId, $code) ?? throw new FinanceNotFound;
    }

    /** Only asks for it: another person decides. */
    public function requestVoid(string $operationId, string $id, int $expectedRevision, string $reason): array
    {
        $actor = $this->operations->reader(self::WRITE);
        if ($this->store->find($actor->operatorId, $actor->branchId, $id) === null) {
            throw new FinanceNotFound;
        }

        return $this->approvals->request($operationId, ExpenseVoid::KIND, $id, $expectedRevision, $reason, self::WRITE, operatorWide: false);
    }

    public function list(array $filters, int $page): array
    {
        $actor = $this->records->reader($filters['branch_id'] ?? null);
        $result = $this->store->list($actor->operatorId, $actor->branchId, $filters, $page);

        return [...$result, 'data' => $this->records->named($result['data'], 'registered_by', ['void'])];
    }

    public function find(string $id): array
    {
        $actor = $this->records->reader();

        return $this->records->named([$this->store->find($actor->operatorId, $actor->branchId, $id) ?? throw new FinanceNotFound], 'registered_by', ['void'])[0];
    }
}
