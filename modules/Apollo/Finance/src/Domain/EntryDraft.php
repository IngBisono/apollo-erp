<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

use InvalidArgumentException;

/** A balanced entry before it reaches the ledger. It never exists as a stored draft. */
final readonly class EntryDraft
{
    public const LOCAL_CURRENCY = 'DOP';

    public const CURRENCIES = ['DOP', 'USD'];

    public const MAX_LINES = 500;

    public string $description;

    /** @param list<EntryLine> $lines */
    public function __construct(
        public string $journal,
        public BusinessDate $date,
        public string $currency,
        string $description,
        public array $lines,
        public ?string $branchId = null,
    ) {
        if (! FinanceText::isRole($journal) || ! in_array($currency, self::CURRENCIES, true) || count($lines) > self::MAX_LINES
            || ($branchId !== null && ! FinanceText::isBranch($branchId))) {
            throw new InvalidArgumentException('Invalid entry.');
        }
        $this->description = FinanceText::line($description, 200);
        $debit = array_sum(array_map(static fn (EntryLine $line): int => $line->debit ? $line->cents : 0, $lines));
        $credit = array_sum(array_map(static fn (EntryLine $line): int => $line->debit ? 0 : $line->cents, $lines));
        if ($debit === 0 || $debit !== $credit) {
            throw new InvalidArgumentException('Debits and credits must match.');
        }
    }

    /** @return list<string> */
    public function accounts(): array
    {
        return array_values(array_unique(array_map(static fn (EntryLine $line): string => $line->account, $this->lines)));
    }

    /**
     * Pesos of every line, in order. Each side adds up to the total converted at the given rate.
     *
     * @param  int  $preceding  Cents of the same document converted before.
     * @return list<int>
     */
    public function pesos(?ExchangeRate $rate, int $preceding = 0): array
    {
        if (($rate === null) !== ($this->currency === self::LOCAL_CURRENCY)) {
            throw new InvalidArgumentException('A foreign currency entry needs its rate.');
        }
        $pesos = array_map(static fn (EntryLine $line): int => $line->cents, $this->lines);
        if ($rate !== null) {
            foreach ([true, false] as $debit) {
                $side = array_keys(array_filter($this->lines, static fn (EntryLine $line): bool => $line->debit === $debit));
                $converted = $rate->allocate(array_map(fn (int $index): int => $this->lines[$index]->cents, $side), $preceding);
                $pesos = array_replace($pesos, array_combine($side, $converted));
            }
        }
        if (min($pesos) <= 0) {
            throw new InvalidArgumentException('A line is worth less than one cent.');
        }

        return $pesos;
    }

    /** @return array<string, mixed> */
    public function fields(): array
    {
        return [
            'journal'     => $this->journal, 'date' => $this->date->value, 'currency' => $this->currency,
            'description' => $this->description, 'branch_id' => $this->branchId,
            'lines'       => array_map(static fn (EntryLine $line): array => $line->fields(), $this->lines),
        ];
    }
}
