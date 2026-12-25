<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use InvalidArgumentException;

/** What the ledger must store, already in pesos and with resolved accounts. */
final readonly class LedgerPosting
{
    /** @param non-empty-list<array{account_id: int, label: string, debit: int, credit: int, amount: int}> $lines Cents; amount is signed and in the document currency. */
    public function __construct(
        public int $companyId,
        public int $userId,
        public int $journalId,
        public string $date,
        public string $currency,
        public string $description,
        public array $lines,
    ) {
        $debit = array_sum(array_column($lines, 'debit'));
        if ($debit <= 0 || $debit !== array_sum(array_column($lines, 'credit')) || array_sum(array_column($lines, 'amount')) !== 0) {
            throw new InvalidArgumentException('Debits and credits must match.');
        }
    }
}
