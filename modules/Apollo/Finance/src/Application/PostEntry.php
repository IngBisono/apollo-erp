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
    private const WRITE = ['finance.invoice', 'finance.receivable', 'finance.payable', 'finance.treasury', 'finance.refund'];

    public function __construct(
        private FinanceOperations $operations,
        private EntryStore $entries,
        private ExchangeRateStore $rates,
        private PeriodStore $periods,
        private Ledger $ledger,
    ) {}

    public function post(string $operationId, EntryDraft $draft): array
    {
        $operation = FinanceOperation::create($operationId, 'entry', 'posted', $draft->fields());

        return $this->operations->run($operation, self::WRITE, function (AuthorizedActor $actor) use ($operationId, $draft): array {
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
                throw new FinanceConflict('The month is not open.');
            }
            $target = $this->entries->resolve($operator, $draft->branchId, $draft->journal, $draft->accounts());
            $rate = $draft->currency === EntryDraft::LOCAL_CURRENCY ? null
                : $this->rates->approvedOn($operator, $draft->date->value) ?? throw new FinanceConflict('The day has no approved rate.');
            $pesos = $draft->pesos($rate === null ? null : new ExchangeRate($rate['rate']));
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
            ];
            $this->entries->seal($operator, $entry);

            return [null, [...$entry, 'revision' => 1]];
        }, operatorWide: false);
    }
}
