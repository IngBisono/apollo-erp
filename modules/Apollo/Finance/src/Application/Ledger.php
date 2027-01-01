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

    /**
     * Income statement in pesos (DOP) computed in SQL with numeric for sealed Apollo entries in [$from, $to].
     *
     * @return array{
     *   income: array{accounts: list<array{role: ?string, code: ?string, name: string, amount: string}>, subtotal: string},
     *   direct_cost: array{accounts: list<array{role: ?string, code: ?string, name: string, amount: string}>, subtotal: string},
     *   gross_profit: string,
     *   other_expenses: array{accounts: list<array{role: ?string, code: ?string, name: string, amount: string}>, subtotal: string},
     *   other_income: array{accounts: list<array{role: ?string, code: ?string, name: string, amount: string}>, subtotal: string},
     *   net_income: string,
     *   unclassified: array{accounts: list<array{role: ?string, code: ?string, name: string, amount: string}>, subtotal: string}
     * }
     */
    public function incomeStatement(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array;

    /**
     * Balance sheet in pesos (DOP) computed in SQL with numeric for sealed Apollo entries up to $asOf.
     *
     * @return array{
     *   balanced: bool,
     *   assets: array{accounts: list<array{role: ?string, code: ?string, name: string, amount: string}>, subtotal: string},
     *   liabilities: array{accounts: list<array{role: ?string, code: ?string, name: string, amount: string}>, subtotal: string},
     *   equity: array{accounts: list<array{role: ?string, code: ?string, name: string, amount: string}>, accumulated_result: array{calculated: bool, amount: string}, subtotal: string},
     *   liabilities_and_equity: string,
     *   unclassified: array{accounts: list<array{role: ?string, code: ?string, name: string, amount: string}>, subtotal: string}
     * }
     */
    public function balanceSheet(int $companyId, string $operatorId, ?string $branchId, string $asOf): array;

    /**
     * Accounting cash flow in [$from, $to] for sealed Apollo entries: per-box figures in each box's
     * currency plus DOP book-value totals, grouped by counterpart reason, with internal transfers separated.
     *
     * @return array{
     *   balanced: bool,
     *   summary: array{opening_balance: string, inflows: string, outflows: string, transfers: string, closing_balance: string},
     *   reasons: list<array{reason: string, inflows: string, outflows: string, net: string}>,
     *   boxes: list<array{branch_id: string, type: string, currency: string, opening_balance: string, inflows: string, outflows: string, transfers: string, closing_balance: string, book_opening_balance: string, book_inflows: string, book_outflows: string, book_transfers: string, book_closing_balance: string}>
     * }
     */
    public function cashFlow(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array;

    /**
     * Streams sealed Apollo entry lines in chunks ordered by entry_date, number, and line id.
     *
     * @param  callable(list<array{number: string, entry_date: string, journal: string, branch_id: ?string, description: string, account_code: ?string, account_name: string, label: string, debit: string, credit: string, currency: string, amount: string, rate: ?string}>): void  $onChunk
     */
    public function streamExportLines(int $companyId, string $operatorId, ?string $branchId, string $from, string $to, ?string $journal, int $chunkSize, callable $onChunk): void;
}
