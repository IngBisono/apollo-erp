<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

use InvalidArgumentException;

/** Cash taken from the box of one branch to its bank, in the same currency. */
final readonly class DepositDraft
{
    public TreasuryBox $box;

    public TreasuryBox $bank;

    public string $reference;

    public function __construct(string $branchId, string $currency, public string $amount, public BusinessDate $date, string $reference)
    {
        $this->box = new TreasuryBox($branchId, 'cash', $currency);
        $this->bank = new TreasuryBox($branchId, 'bank', $currency);
        if (Cents::parse($amount) === 0) {
            throw new InvalidArgumentException('Invalid deposit.');
        }
        $this->reference = FinanceText::line($reference, 120);
    }

    /** @return array<string, string> */
    public function fields(): array
    {
        return ['branch_id' => $this->box->branchId, 'currency' => $this->box->currency, 'amount' => $this->amount, 'deposit_date' => $this->date->value, 'reference' => $this->reference];
    }
}
