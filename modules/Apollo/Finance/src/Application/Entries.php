<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\EntriesExport;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\FinanceText;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\AuthorizedActor;
use InvalidArgumentException;
use RuntimeException;
use Throwable;

/** Read side of the entries: Apollo knows which ones are its own, the ledger knows what they say. */
final readonly class Entries
{
    public function __construct(
        private FinanceOperations $operations,
        private EntryStore $entries,
        private Ledger $ledger,
        private int $maxExportLines = EntriesExport::MAX_LINES,
    ) {}

    public function list(array $filters, int $page): array
    {
        $actor = $this->operations->reader();
        $result = $this->entries->list($actor->operatorId, $actor->branchId, $filters, $page);
        $result['data'] = $this->present($actor->operatorId, $result['data']);

        return $result;
    }

    public function find(string $id): array
    {
        $actor = $this->operations->reader();
        $entry = $this->entries->find($actor->operatorId, $actor->branchId, $id) ?? throw new FinanceNotFound;

        return $this->present($actor->operatorId, [$entry])[0];
    }

    /**
     * Trial balance in pesos (DOP) for sealed Apollo entries up to $to, with opening balances before $from.
     *
     * @return array{from: string, to: string, currency: string, balanced: bool, rows: list<array{account: array{role: ?string, code: ?string, name: string}, opening_balance: string, debit: string, credit: string, closing_balance: string}>, totals: array{opening_balance: string, debit: string, credit: string, closing_balance: string}}
     */
    public function trialBalance(string $from, string $to): array
    {
        $fromDate = BusinessDate::on($from);
        $toDate = BusinessDate::on($to);
        if ($fromDate->value > $toDate->value) {
            throw new InvalidArgumentException('Invalid trial balance date range.');
        }
        $actor = $this->operations->reader();
        $company = $this->entries->company($actor->operatorId);
        if ($company === null) {
            return [
                'from'     => $fromDate->value,
                'to'       => $toDate->value,
                'currency' => EntryDraft::LOCAL_CURRENCY,
                'balanced' => true,
                'rows'     => [],
                'totals'   => [
                    'opening_balance' => '0.00',
                    'debit'           => '0.00',
                    'credit'          => '0.00',
                    'closing_balance' => '0.00',
                ],
            ];
        }

        return [
            'from'     => $fromDate->value,
            'to'       => $toDate->value,
            'currency' => EntryDraft::LOCAL_CURRENCY,
            ...$this->ledger->trialBalance($company, $actor->operatorId, $actor->branchId, $fromDate->value, $toDate->value),
        ];
    }

    /**
     * Income statement in pesos (DOP) for sealed Apollo entries between $from and $to.
     *
     * @return array{
     *   from: string,
     *   to: string,
     *   currency: string,
     *   income: array{accounts: list<array{role: ?string, code: ?string, name: string, amount: string}>, subtotal: string},
     *   direct_cost: array{accounts: list<array{role: ?string, code: ?string, name: string, amount: string}>, subtotal: string},
     *   gross_profit: string,
     *   other_expenses: array{accounts: list<array{role: ?string, code: ?string, name: string, amount: string}>, subtotal: string},
     *   other_income: array{accounts: list<array{role: ?string, code: ?string, name: string, amount: string}>, subtotal: string},
     *   net_income: string,
     *   unclassified: array{accounts: list<array{role: ?string, code: ?string, name: string, amount: string}>, subtotal: string}
     * }
     */
    public function incomeStatement(string $from, string $to): array
    {
        $fromDate = BusinessDate::on($from);
        $toDate = BusinessDate::on($to);
        if ($fromDate->value > $toDate->value) {
            throw new InvalidArgumentException('Invalid income statement date range.');
        }
        $actor = $this->operations->reader();
        $company = $this->entries->company($actor->operatorId);
        if ($company === null) {
            $empty = ['accounts' => [], 'subtotal' => '0.00'];

            return [
                'from'           => $fromDate->value,
                'to'             => $toDate->value,
                'currency'       => EntryDraft::LOCAL_CURRENCY,
                'income'         => $empty,
                'direct_cost'    => $empty,
                'gross_profit'   => '0.00',
                'other_expenses' => $empty,
                'other_income'   => $empty,
                'net_income'     => '0.00',
                'unclassified'   => $empty,
            ];
        }

        return [
            'from'     => $fromDate->value,
            'to'       => $toDate->value,
            'currency' => EntryDraft::LOCAL_CURRENCY,
            ...$this->ledger->incomeStatement($company, $actor->operatorId, $actor->branchId, $fromDate->value, $toDate->value),
        ];
    }

    /**
     * Balance sheet in pesos (DOP) for sealed Apollo entries up to $asOf.
     *
     * @return array{
     *   as_of: string,
     *   currency: string,
     *   balanced: bool,
     *   assets: array{accounts: list<array{role: ?string, code: ?string, name: string, amount: string}>, subtotal: string},
     *   liabilities: array{accounts: list<array{role: ?string, code: ?string, name: string, amount: string}>, subtotal: string},
     *   equity: array{accounts: list<array{role: ?string, code: ?string, name: string, amount: string}>, accumulated_result: array{calculated: bool, amount: string}, subtotal: string},
     *   liabilities_and_equity: string,
     *   unclassified: array{accounts: list<array{role: ?string, code: ?string, name: string, amount: string}>, subtotal: string}
     * }
     */
    public function balanceSheet(string $asOf): array
    {
        $asOfDate = BusinessDate::on($asOf);
        $actor = $this->operations->reader();
        $company = $this->entries->company($actor->operatorId);
        if ($company === null) {
            $empty = ['accounts' => [], 'subtotal' => '0.00'];

            return [
                'as_of'       => $asOfDate->value,
                'currency'    => EntryDraft::LOCAL_CURRENCY,
                'balanced'    => true,
                'assets'      => $empty,
                'liabilities' => $empty,
                'equity'      => [
                    'accounts'           => [],
                    'accumulated_result' => ['calculated' => true, 'amount' => '0.00'],
                    'subtotal'           => '0.00',
                ],
                'liabilities_and_equity' => '0.00',
                'unclassified'           => $empty,
            ];
        }

        return [
            'as_of'    => $asOfDate->value,
            'currency' => EntryDraft::LOCAL_CURRENCY,
            ...$this->ledger->balanceSheet($company, $actor->operatorId, $actor->branchId, $asOfDate->value),
        ];
    }

    /**
     * Accounting cash flow in [$from, $to] for sealed Apollo entries, optionally filtered by branch_id
     * (branch-scoped memberships always see only their own branch).
     *
     * @return array{
     *   from: string,
     *   to: string,
     *   branch_id: ?string,
     *   currency: string,
     *   balanced: bool,
     *   summary: array{opening_balance: string, inflows: string, outflows: string, transfers: string, closing_balance: string},
     *   reasons: list<array{reason: string, inflows: string, outflows: string, net: string}>,
     *   boxes: list<array{branch_id: string, type: string, currency: string, opening_balance: string, inflows: string, outflows: string, transfers: string, closing_balance: string, book_opening_balance: string, book_inflows: string, book_outflows: string, book_transfers: string, book_closing_balance: string}>
     * }
     */
    public function cashFlow(string $from, string $to, ?string $branchId = null): array
    {
        $fromDate = BusinessDate::on($from);
        $toDate = BusinessDate::on($to);
        if ($fromDate->value > $toDate->value) {
            throw new InvalidArgumentException('Invalid cash flow date range.');
        }
        if ($branchId !== null && ! FinanceText::isBranch($branchId)) {
            throw new InvalidArgumentException('Invalid branch.');
        }
        $actor = $this->operations->reader();
        if ($actor->branchId !== null && ($branchId ?? $actor->branchId) !== $actor->branchId) {
            throw new AccessDenied;
        }
        $effectiveBranchId = $actor->branchId ?? $branchId;
        $company = $this->entries->company($actor->operatorId);
        if ($company === null) {
            return [
                'from'      => $fromDate->value,
                'to'        => $toDate->value,
                'branch_id' => $effectiveBranchId,
                'currency'  => EntryDraft::LOCAL_CURRENCY,
                'balanced'  => true,
                'summary'   => [
                    'opening_balance' => '0.00',
                    'inflows'         => '0.00',
                    'outflows'        => '0.00',
                    'transfers'       => '0.00',
                    'closing_balance' => '0.00',
                ],
                'reasons' => [],
                'boxes'   => [],
            ];
        }

        return [
            'from'      => $fromDate->value,
            'to'        => $toDate->value,
            'branch_id' => $effectiveBranchId,
            'currency'  => EntryDraft::LOCAL_CURRENCY,
            ...$this->ledger->cashFlow($company, $actor->operatorId, $effectiveBranchId, $fromDate->value, $toDate->value),
        ];
    }

    /**
     * Validates, generates complete RFC 4180 CSV into an unpersisted php://temp stream,
     * and audits the actually written line count inside the same transaction.
     *
     * @param  array{from: string, to: string, journal?: ?string}  $filters
     * @return array{filename: string, line_count: int, size: int, stream: callable(callable(string): void): void}
     */
    public function export(string $operationId, array $filters): array
    {
        $export = new EntriesExport($filters['from'], $filters['to'], $filters['journal'] ?? null);
        $operation = FinanceOperation::create($operationId, 'entries_export', 'exported', [
            'from'    => $export->from,
            'to'      => $export->to,
            'journal' => $export->journal,
        ]);
        $buffer = fopen('php://temp/maxmemory:1048576', 'w+b');
        if ($buffer === false) {
            throw new RuntimeException('Unable to open temporary CSV buffer.');
        }

        $generated = false;
        try {
            $recorded = $this->operations->run($operation, FinanceOperations::VIEW, function (AuthorizedActor $actor) use ($export, $buffer, &$generated): array {
                $lineCount = $this->writeCsv($buffer, $actor, $export);
                $generated = true;

                return [null, [
                    'revision'   => 1,
                    'from'       => $export->from,
                    'to'         => $export->to,
                    'journal'    => $export->journal,
                    'branch_id'  => $actor->branchId,
                    'line_count' => $lineCount,
                ]];
            }, operatorWide: false);

            if (! $generated) {
                $actor = $this->operations->reader();
                $this->writeCsv($buffer, $actor, $export);
            }

            $size = ftell($buffer);
            if ($size === false) {
                throw new RuntimeException('Unable to determine CSV size.');
            }
            rewind($buffer);
        } catch (Throwable $error) {
            if (is_resource($buffer)) {
                fclose($buffer);
            }
            throw $error;
        }

        return [
            'filename'   => EntriesExport::filename($export->from, $export->to, $export->journal),
            'line_count' => (int) $recorded['line_count'],
            'size'       => $size,
            'stream'     => static function (callable $write) use ($buffer): void {
                try {
                    while (! feof($buffer)) {
                        $chunk = fread($buffer, 65536);
                        if ($chunk === false || $chunk === '') {
                            break;
                        }
                        $write($chunk);
                    }
                } finally {
                    if (is_resource($buffer)) {
                        fclose($buffer);
                    }
                }
            },
        ];
    }

    /** @param resource $buffer */
    private function writeCsv($buffer, AuthorizedActor $actor, EntriesExport $export): int
    {
        if (! ftruncate($buffer, 0) || ! rewind($buffer)) {
            throw new RuntimeException('Unable to reset temporary CSV buffer.');
        }
        if (fwrite($buffer, EntriesExport::csvHeader()) === false) {
            throw new RuntimeException('Unable to write CSV header.');
        }

        $company = $this->entries->company($actor->operatorId);
        if ($company === null) {
            return 0;
        }

        $lineCount = 0;
        $maxLines = $this->maxExportLines;
        $this->ledger->streamExportLines(
            $company,
            $actor->operatorId,
            $actor->branchId,
            $export->from,
            $export->to,
            $export->journal,
            1000,
            static function (array $rows) use ($buffer, &$lineCount, $maxLines): void {
                $count = count($rows);
                if ($lineCount + $count > $maxLines) {
                    throw new FinanceConflict('Too many entry lines to export.', FinanceConflict::EXPORT_TOO_LARGE);
                }
                $chunk = '';
                foreach ($rows as $row) {
                    $chunk .= EntriesExport::csvLine($row);
                }
                if ($chunk !== '' && fwrite($buffer, $chunk) === false) {
                    throw new RuntimeException('Unable to write CSV chunk.');
                }
                $lineCount += $count;
            },
        );

        return $lineCount;
    }

    /** @param list<array<string, mixed>> $entries @return list<array<string, mixed>> */
    private function present(string $operator, array $entries): array
    {
        if ($entries === []) {
            return [];
        }
        $moves = $this->ledger->read((int) $this->entries->company($operator), array_column($entries, 'move_id'));
        $roles = $this->entries->accountRoles($operator);

        return array_map(static function (array $entry) use ($moves, $roles): array {
            $move = $moves[$entry['move_id']];
            unset($entry['move_id']);

            return [...$entry, 'description' => $move['description'], 'lines' => array_map(static fn (array $line): array => [
                'account' => ['role' => $roles[$line['account_id']] ?? null, 'code' => $line['account_code'], 'name' => $line['account_name']],
                'label'   => $line['label'], 'debit' => $line['debit'], 'credit' => $line['credit'], 'amount' => $line['amount'],
            ], $move['lines'])];
        }, $entries);
    }
}
