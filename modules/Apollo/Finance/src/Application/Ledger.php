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

    /**
     * Trial balance in pesos (DOP) computed in SQL with numeric, only for sealed Apollo entries.
     *
     * @return array{rows: list<array{account: array{role: ?string, code: ?string, name: string}, opening_balance: string, debit: string, credit: string, closing_balance: string}>, totals: array{opening_balance: string, debit: string, credit: string, closing_balance: string}, balanced: bool}
     */
    public function trialBalance(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array;

    public function countExportLines(int $companyId, string $operatorId, ?string $branchId, string $from, string $to, ?string $journal): int;

    /**
     * Streams sealed Apollo entry lines in chunks ordered by entry_date, number, and line id.
     *
     * @param  callable(list<array{number: string, entry_date: string, journal: string, branch_id: ?string, description: string, account_code: ?string, account_name: string, label: string, debit: string, credit: string, currency: string, amount: string, rate: ?string}>): void  $onChunk
     */
    public function streamExportLines(int $companyId, string $operatorId, ?string $branchId, string $from, string $to, ?string $journal, int $chunkSize, callable $onChunk): void;
}
