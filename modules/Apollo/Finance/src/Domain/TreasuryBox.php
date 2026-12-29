<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

use InvalidArgumentException;

/** Where one branch keeps its money in one currency: its cash box or its bank. */
final readonly class TreasuryBox
{
    public const TYPES = ['cash', 'bank'];

    public const CASH = ['cash_dop', 'cash_usd'];

    /** Always held in this order. */
    public const ROLES = ['bank_dop', 'bank_usd', ...self::CASH];

    /** Role of its account and of its journal. */
    public string $role;

    public function __construct(public string $branchId, public string $type, public string $currency)
    {
        if (! FinanceText::isBranch($branchId) || ! in_array($type, self::TYPES, true) || ! in_array($currency, EntryDraft::CURRENCIES, true)) {
            throw new InvalidArgumentException('Invalid box.');
        }
        $this->role = $type.'_'.strtolower($currency);
    }
}
