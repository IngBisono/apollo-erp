<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\AccountingMonth;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\ExchangeRate;
use Apollo\Finance\Domain\TreasuryBox;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\AuthorizedActor;

/**
 * Posts one entry and its Apollo record in the same transaction. Use cases that own a document call it
 * inside theirs, so the document and the entry are saved or discarded together.
 */
final readonly class PostEntry
{
    private const WRITE = ['finance.invoice', 'finance.receivable', 'finance.payable', 'finance.treasury', 'finance.refund', 'approvals.manager'];

    private const DIFFERENCE = 'exchange_difference';

    public function __construct(
        private FinanceOperations $operations,
        private EntryStore $entries,
        private ExchangeRateStore $rates,
        private PeriodStore $periods,
        private BoxStore $boxes,
        private Ledger $ledger,
    ) {}

    /** @param ?string $cashClosingId The count whose approved difference it posts: the only entry that enters its closed day. */
    public function post(string $operationId, EntryDraft $draft, ?string $cashClosingId = null): array
    {
        return $this->write($operationId, $draft, $cashClosingId === null ? [] : ['cash_closing_id' => $cashClosingId], function (string $operator) use ($draft): array {
            $rate = $draft->currency === EntryDraft::LOCAL_CURRENCY ? null
                : $this->rates->approvedOn($operator, $draft->date->value) ?? throw new FinanceConflict('The day has no approved rate.', FinanceConflict::RATE_MISSING);

            return [$rate, $draft->pesos(self::rate($rate))];
        });
    }

    /**
     * Takes back all or part of an entry at its own rate, whatever the rate of the new date.
     *
     * @param  int  $settled  Cents of its document already taken back or paid. With them, the pesos of every part add up to the original.
     */
    public function reverse(string $operationId, EntryDraft $draft, string $entryId, int $settled): array
    {
        return $this->write($operationId, $draft, ['reverses_entry_id' => $entryId], function (string $operator) use ($draft, $entryId, $settled): array {
            $rate = $this->rateOf($operator, $entryId, $draft->currency);

            return [$rate, $draft->pesos(self::rate($rate), $settled)];
        }, ['settled' => $settled]);
    }

    /**
     * Settles a receivable or payable at the invoice rate against an advance at the receipt or payment rate.
     * The difference in pesos is not worth any dollar.
     *
     * @param  EntryDraft  $draft  The line of the advance and then the one of the debt.
     * @param  int  $used  Cents of the receipt or payment that precede the amount.
     * @param  int  $settled  Cents of the invoice that precede the amount.
     */
    public function settle(string $operationId, EntryDraft $draft, string $receiptEntryId, int $used, string $invoiceEntryId, int $settled, bool $supplier = false): array
    {
        $links = $supplier ? ['payment_entry_id' => $receiptEntryId, 'supplier_invoice_entry_id' => $invoiceEntryId]
            : ['receipt_entry_id' => $receiptEntryId, 'invoice_entry_id' => $invoiceEntryId];

        return $this->write($operationId, $draft, $links,
            function (string $operator) use ($draft, $receiptEntryId, $used, $invoiceEntryId, $settled): array {
                $rate = $this->rateOf($operator, $receiptEntryId, $draft->currency);
                $pesos = static fn (?array $rate, int $index, int $preceding): int => self::rate($rate)?->allocate([$draft->lines[$index]->cents], $preceding)[0] ?? $draft->lines[$index]->cents;

                return [$rate, [$pesos($rate, 0, $used), $pesos($this->rateOf($operator, $invoiceEntryId, $draft->currency), 1, $settled)]];
            }, ['used' => $used, 'settled' => $settled]);
    }

    /** @return ?array{id: string, rate: string} */
    private function rateOf(string $operator, string $entryId, string $currency): ?array
    {
        $entry = $this->entries->find($operator, null, $entryId) ?? throw new FinanceNotFound;
        if ($entry['currency'] !== $currency) {
            throw new FinanceConflict('It keeps the currency of its entry.');
        }

        return $entry['rate_id'] === null ? null : ['id' => $entry['rate_id'], 'rate' => $entry['rate']];
    }

    /** @param ?array{id: string, rate: string} $rate */
    private static function rate(?array $rate): ?ExchangeRate
    {
        return $rate === null ? null : new ExchangeRate($rate['rate']);
    }

    /**
     * @param  array<string, string>  $links  Entries it depends on.
     * @param  callable(string): array{?array{id: string, rate: string}, list<int>}  $value  Rate it keeps and pesos of every line.
     * @param  array<string, int>  $preceding
     */
    private function write(string $operationId, EntryDraft $draft, array $links, callable $value, array $preceding = []): array
    {
        $operation = FinanceOperation::create($operationId, 'entry', 'posted', [...$draft->fields(), ...$links, ...$preceding]);

        return $this->operations->run($operation, self::WRITE, function (AuthorizedActor $actor) use ($operationId, $draft, $links, $value): array {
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
            foreach (array_intersect(TreasuryBox::ROLES, $draft->accounts()) as $box) {
                $this->boxes->hold($operator, (string) $draft->branchId, $box);
                if (! isset($links['cash_closing_id']) && $draft->date->value <= $this->boxes->closedThrough($operator, (string) $draft->branchId, $box)) {
                    throw new FinanceConflict('The cash box is already closed on that day.', FinanceConflict::CASH_DAY_CLOSED);
                }
            }
            $target = $this->entries->resolve($operator, $draft->branchId, $draft->journal, [...$draft->accounts(), self::DIFFERENCE]);
            [$rate, $pesos] = $value($operator);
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
            $difference = array_sum(array_column($lines, 'debit')) - array_sum(array_column($lines, 'credit'));
            if ($difference !== 0) {
                $lines[] = [
                    'account_id' => $target['accounts'][self::DIFFERENCE]['account_id'] ?? throw new FinanceConflict('Unknown account role.'), 'label' => 'Diferencia de cambio',
                    'debit'      => max(-$difference, 0), 'credit' => max($difference, 0), 'amount' => 0,
                ];
            }
            $posted = $this->ledger->post(new LedgerPosting($company, $actor->userId,
                $target['journal_id'] ?? throw new FinanceConflict('Unknown journal role.'),
                $draft->date->value, $draft->currency, $draft->description, $lines));
            $entry = [
                'id'        => $operationId, 'move_id' => $posted['move_id'], 'number' => $posted['number'], 'journal' => $draft->journal,
                'branch_id' => $draft->branchId, 'entry_date' => $draft->date->value, 'currency' => $draft->currency,
                'rate_id'   => $rate['id'] ?? null, 'rate' => $rate['rate'] ?? null,
                ...$links,
            ];
            $this->entries->seal($operator, $entry);

            return [null, [...$entry, 'revision' => 1]];
        }, operatorWide: false);
    }
}
