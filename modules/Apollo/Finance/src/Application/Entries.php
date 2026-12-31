<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\EntriesExport;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Identity\Contracts\AuthorizedActor;
use InvalidArgumentException;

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
     * Validates, audits and prepares a chunked CSV stream of posted entry lines without keeping the file.
     *
     * @param  array{from: string, to: string, journal?: ?string}  $filters
     * @return array{filename: string, line_count: int, stream: callable(callable(string): void): void}
     */
    public function export(string $operationId, array $filters): array
    {
        $export = new EntriesExport($filters['from'], $filters['to'], $filters['journal'] ?? null);
        $operation = FinanceOperation::create($operationId, 'entries_export', 'exported', [
            'from'    => $export->from,
            'to'      => $export->to,
            'journal' => $export->journal,
        ]);
        $recorded = $this->operations->run($operation, FinanceOperations::VIEW, function (AuthorizedActor $actor) use ($export): array {
            $company = $this->entries->company($actor->operatorId);
            $lineCount = $company === null
                ? 0
                : $this->ledger->countExportLines($company, $actor->operatorId, $actor->branchId, $export->from, $export->to, $export->journal);
            if ($lineCount > $this->maxExportLines) {
                throw new FinanceConflict('Too many entry lines to export.', FinanceConflict::EXPORT_TOO_LARGE);
            }

            return [null, [
                'revision'   => 1,
                'from'       => $export->from,
                'to'         => $export->to,
                'journal'    => $export->journal,
                'branch_id'  => $actor->branchId,
                'line_count' => $lineCount,
            ]];
        }, operatorWide: false);

        $actor = $this->operations->reader();
        $company = $this->entries->company($actor->operatorId);

        return [
            'filename'   => EntriesExport::filename($export->from, $export->to, $export->journal),
            'line_count' => (int) $recorded['line_count'],
            'stream'     => function (callable $write) use ($company, $actor, $export): void {
                $write(EntriesExport::csvHeader());
                if ($company === null) {
                    return;
                }
                $this->ledger->streamExportLines(
                    $company,
                    $actor->operatorId,
                    $actor->branchId,
                    $export->from,
                    $export->to,
                    $export->journal,
                    1000,
                    static function (array $rows) use ($write): void {
                        $buffer = '';
                        foreach ($rows as $row) {
                            $buffer .= EntriesExport::csvLine($row);
                        }
                        if ($buffer !== '') {
                            $write($buffer);
                        }
                    },
                );
            },
        ];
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
