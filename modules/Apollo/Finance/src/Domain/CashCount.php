<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

/** What somebody counted in a cash box at the end of a day, before seeing what the ledger expects. */
final readonly class CashCount
{
    public TreasuryBox $box;

    public ?string $reason;

    public function __construct(string $branchId, string $currency, public BusinessDate $date, public string $amount, ?string $reason)
    {
        $this->box = new TreasuryBox($branchId, 'cash', $currency);
        Cents::parse($amount);
        $this->reason = $reason === null ? null : FinanceText::line($reason, 500);
    }

    /** Cents that are left over, or missing when negative. */
    public function difference(string $expected): int
    {
        return Cents::parse($this->amount) - Cents::signed($expected);
    }

    /** @return array<string, ?string> */
    public function fields(): array
    {
        return ['branch_id' => $this->box->branchId, 'currency' => $this->box->currency, 'closing_date' => $this->date->value, 'counted_amount' => $this->amount, 'reason' => $this->reason];
    }
}
