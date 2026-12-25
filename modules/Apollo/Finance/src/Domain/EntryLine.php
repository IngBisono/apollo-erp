<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

use InvalidArgumentException;

/** One side of an entry against an account role, in the currency of the document. */
final readonly class EntryLine
{
    public string $label;

    private function __construct(public string $account, public bool $debit, public int $cents, string $label)
    {
        if (! FinanceText::isRole($account) || $cents <= 0) {
            throw new InvalidArgumentException('Invalid entry line.');
        }
        $this->label = FinanceText::line($label, 200);
    }

    public static function debit(string $account, string $amount, string $label): self
    {
        return new self($account, true, Cents::parse($amount), $label);
    }

    public static function credit(string $account, string $amount, string $label): self
    {
        return new self($account, false, Cents::parse($amount), $label);
    }

    /** @return array{account: string, debit: bool, cents: int, label: string} */
    public function fields(): array
    {
        return ['account' => $this->account, 'debit' => $this->debit, 'cents' => $this->cents, 'label' => $this->label];
    }
}
