<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\AccountingMonth;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\ExchangeRate;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\AuthorizedActor;

/**
 * Posts one entry and its Apollo record in the same transaction. Use cases that own a document call it
 * inside theirs, so the document and the entry are saved or discarded together.
 */
final readonly class PostEntry
{
    private const WRITE = ['finance.invoice', 'finance.receivable', 'finance.payable', 'finance.treasury', 'finance.refund', 'approvals.manager'];

    public function __construct(
        private FinanceOperations $operations,
        private EntryStore $entries,
        private ExchangeRateStore $rates,
        private PeriodStore $periods,
        private Ledger $ledger,
    ) {}

    public function post(string $operationId, EntryDraft $draft): array
    {
        return $this->write($operationId, $draft, null, 0);
    }

    /**
     * Takes back all or part of an entry at its own rate, whatever the rate of the new date.
     *
     * @param  int  $reversed  Cents taken back before. With them, the pesos of every part add up to the original.
     */
    public function reverse(string $operationId, EntryDraft $draft, string $entryId, int $reversed): array
    {
        return $this->write($operationId, $draft, $entryId, $reversed);
    }

    private function write(string $operationId, EntryDraft $draft, ?string $reverses, int $reversed): array
    {
        $intent = $reverses === null ? $draft->fields() : [...$draft->fields(), 'reverses' => $reverses, 'reversed' => $reversed];
        $operation = FinanceOperation::create($operationId, 'entry', 'posted', $intent);

        return $this->operations->run($operation, self::WRITE, function (AuthorizedActor $actor) use ($operationId, $draft, $reverses, $reversed): array {
            if ($actor->branchId !== null && $actor->branchId !== $draft->branchId) {
                throw new AccessDenied;
            }
            $operator = $actor->operatorId;
            $company = $this->entries->company($operator) ?? throw new FinanceConflict('The ledger is not provisioned.');
            // A shared journal would accept it, and the entry could never be corrected.
            if ($draft->branchId !== null && ! $this->entries->hasBranch($operator, $draft->branchId)) {
                throw new FinanceConflict('The branch is not provisioned.');
            }
            if (! $this->periods->holdOpen($operator, AccountingMonth::of($draft->date)->value)) {
                throw new FinanceConflict('The month is not open.', FinanceConflict::PERIOD_NOT_OPEN);
            }
            $target = $this->entries->resolve($operator, $draft->branchId, $draft->journal, $draft->accounts());
            $original = $reverses === null ? null : $this->entries->find($operator, null, $reverses) ?? throw new FinanceNotFound;
            if ($original !== null && $original['currency'] !== $draft->currency) {
                throw new FinanceConflict('A reversal keeps the currency of its entry.');
            }
            $rate = match (true) {
                $draft->currency === EntryDraft::LOCAL_CURRENCY => null,
                $original !== null                              => ['id' => $original['rate_id'], 'rate' => $original['rate']],
                default                                         => $this->rates->approvedOn($operator, $draft->date->value) ?? throw new FinanceConflict('The day has no approved rate.', FinanceConflict::RATE_MISSING),
            };
            $pesos = $draft->pesos($rate === null ? null : new ExchangeRate($rate['rate']), $reversed);
            $lines = [];
            foreach ($draft->lines as $index => $line) {
                $account = $target['accounts'][$line->account] ?? throw new FinanceConflict('Unknown account role.');
                if ($account['currency'] !== null && $account['currency'] !== $draft->currency) {
                    throw new FinanceConflict('The account holds another currency.');
                }
                $lines[] = [
                    'account_id' => $account['account_id'], 'label' => $line->label,
                    'debit'      => $line->debit ? $pesos[$index] : 0, 'credit' => $line->debit ? 0 : $pesos[$index],
                    'amount'     => $line->debit ? $line->cents : -$line->cents,
                ];
            }
            $posted = $this->ledger->post(new LedgerPosting($company, $actor->userId,
                $target['journal_id'] ?? throw new FinanceConflict('Unknown journal role.'),
                $draft->date->value, $draft->currency, $draft->description, $lines));
            $entry = [
                'id'        => $operationId, 'move_id' => $posted['move_id'], 'number' => $posted['number'], 'journal' => $draft->journal,
                'branch_id' => $draft->branchId, 'entry_date' => $draft->date->value, 'currency' => $draft->currency,
                'rate_id'   => $rate['id'] ?? null, 'rate' => $rate['rate'] ?? null,
                ...($reverses === null ? [] : ['reverses_entry_id' => $reverses]),
            ];
            $this->entries->seal($operator, $entry);

            return [null, [...$entry, 'revision' => 1]];
        }, operatorWide: false);
    }
}
