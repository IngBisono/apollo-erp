<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

/**
 * The only door to the AureusERP ledger. It deliberately offers no way to edit, delete or return an entry
 * to draft: a posted entry is corrected with another entry.
 */
interface Ledger
{
    /** @return array{move_id: int, number: string} */
    public function post(LedgerPosting $posting): array;

    /**
     * @param  list<int>  $moveIds
     * @return array<int, array{number: string, description: string, lines: list<array{account_id: int, account_code: ?string, account_name: string, label: string, debit: string, credit: string, amount: string}>}>
     */
    public function read(int $companyId, array $moveIds): array;
}
