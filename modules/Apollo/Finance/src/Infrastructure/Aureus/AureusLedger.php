<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure\Aureus;

use Apollo\Finance\Application\Ledger;
use Apollo\Finance\Application\LedgerPosting;
use Apollo\Finance\Domain\Cents;
use DateTimeImmutable;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Support\Carbon;
use RuntimeException;
use stdClass;
use Webkul\Account\AccountManager;
use Webkul\Account\Enums\DisplayType;
use Webkul\Account\Enums\MoveState;
use Webkul\Account\Enums\MoveType;
use Webkul\Account\Models\Journal;
use Webkul\Account\Models\Move;
use Webkul\Account\Models\MoveLine;
use Webkul\Support\Enums\SequenceResetFrequency;
use Webkul\Support\Models\Currency;
use Webkul\Support\Services\SequenceService;

/**
 * Posts every Apollo document as an explicit journal entry. AureusERP recalculates and truncates the exchange
 * rate of its invoice types on each save, while it keeps the debit, credit and currency amounts of an entry.
 */
final readonly class AureusLedger implements Ledger
{
    public function __construct(private ConnectionInterface $database, private AccountManager $accounting) {}

    public function post(LedgerPosting $posting): array
    {
        if ($this->database->transactionLevel() === 0) {
            throw new RuntimeException('A ledger entry needs the transaction of its document.');
        }

        return BoundCompanyContext::during($posting->companyId, function () use ($posting): array {
            $journal = Journal::query()->findOrFail($posting->journalId);
            $currency = Currency::findByCode($posting->currency) ?? throw new RuntimeException('Unknown ledger currency.');
            $year = substr($posting->date, 0, 4);
            // The number is taken here, already posting. One sequence per year: the yearly reset of AureusERP
            // restarts the count, and repeats numbers, when entries of two years alternate.
            $number = SequenceService::nextFor($journal, 'apollo-'.$year, $posting->companyId, [
                'name'            => $journal->getAttribute('name').' '.$year, 'prefix' => $journal->getAttribute('code').'/'.$year.'/',
                'reset_frequency' => SequenceResetFrequency::NEVER,
            ], Carbon::parse($posting->date));
            $move = Move::query()->create([
                'move_type'  => MoveType::ENTRY, 'state' => MoveState::DRAFT, 'journal_id' => $journal->getKey(),
                'company_id' => $posting->companyId, 'currency_id' => $currency->getKey(), 'creator_id' => $posting->userId,
                'date'       => $posting->date, 'name' => $number, 'sequence_prefix' => $journal->getAttribute('code').'/'.$year,
                'reference'  => $posting->description,
            ]);
            foreach ($posting->lines as $line) {
                MoveLine::query()->create([
                    'move_id'      => (int) $move->getKey(), 'account_id' => $line['account_id'], 'name' => $line['label'],
                    'display_type' => DisplayType::PRODUCT, 'currency_id' => $currency->getKey(), 'creator_id' => $posting->userId,
                    'debit'        => Cents::format($line['debit']), 'credit' => Cents::format($line['credit']),
                    'balance'      => Cents::format($line['debit'] - $line['credit']), 'amount_currency' => Cents::format($line['amount']),
                ]);
            }
            $this->accounting->confirmMove($this->accounting->computeAccountMove($move->refresh()));
            $this->verify((int) $move->getKey(), $number, $posting);

            return ['move_id' => (int) $move->getKey(), 'number' => $number];
        });
    }

    public function read(int $companyId, array $moveIds): array
    {
        $moves = $this->database->table('accounts_account_moves')->where('company_id', $companyId)->whereIn('id', $moveIds)
            ->get(['id', 'name', 'reference'])->keyBy('id');
        $lines = $this->database->table('accounts_account_move_lines as line')->join('accounts_accounts as account', 'account.id', '=', 'line.account_id')
            ->where('line.company_id', $companyId)->whereIn('line.move_id', $moveIds)->orderBy('line.id')
            ->get(['line.move_id', 'line.account_id', 'account.code', 'account.name as account_name', 'line.name as label',
                $this->database->raw('round(line.debit, 2)::text AS debit'), $this->database->raw('round(line.credit, 2)::text AS credit'),
                $this->database->raw('round(line.amount_currency, 2)::text AS amount')])->groupBy('move_id');

        return $moves->map(static fn (stdClass $move): array => [
            'number' => $move->name, 'description' => $move->reference,
            'lines'  => array_values($lines[$move->id]->map(static fn (stdClass $line): array => [
                'account_id' => (int) $line->account_id, 'account_code' => $line->code, 'account_name' => $line->account_name,
                'label'      => $line->label, 'debit' => $line->debit, 'credit' => $line->credit, 'amount' => $line->amount,
            ])->all()),
        ])->all();
    }

    public function trialBalance(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array
    {
        $rows = $this->database->select(<<<'SQL'
            WITH grouped AS (
                SELECT
                    a.id AS account_id,
                    fa.role AS account_role,
                    a.code AS account_code,
                    a.name AS account_name,
                    coalesce(sum(round(l.debit, 2) - round(l.credit, 2)) FILTER (WHERE e.entry_date < ?), 0)::numeric(20,2) AS opening_balance,
                    coalesce(sum(round(l.debit, 2)) FILTER (WHERE e.entry_date >= ?), 0)::numeric(20,2) AS debit,
                    coalesce(sum(round(l.credit, 2)) FILTER (WHERE e.entry_date >= ?), 0)::numeric(20,2) AS credit,
                    coalesce(sum(round(l.debit, 2) - round(l.credit, 2)), 0)::numeric(20,2) AS closing_balance
                FROM apollo_finance_entries e
                JOIN accounts_account_moves m ON m.id = e.move_id AND m.company_id = ?
                JOIN accounts_account_move_lines l ON l.move_id = m.id AND l.company_id = m.company_id
                JOIN accounts_accounts a ON a.id = l.account_id
                LEFT JOIN apollo_finance_accounts fa ON fa.operator_id = e.operator_id AND fa.account_id = a.id
                WHERE e.operator_id = ?
                  AND e.entry_date <= ?
                  AND (?::text IS NULL OR e.branch_id = ?)
                GROUP BY a.id, fa.role, a.code, a.name
            )
            SELECT
                account_role,
                account_code,
                account_name,
                opening_balance::text AS opening_balance,
                debit::text AS debit,
                credit::text AS credit,
                closing_balance::text AS closing_balance
            FROM grouped
            WHERE opening_balance <> 0 OR debit <> 0 OR credit <> 0 OR closing_balance <> 0
            ORDER BY account_code ASC NULLS LAST, account_id ASC
            SQL, [$from, $from, $from, $companyId, $operatorId, $to, $branchId, $branchId]);

        $totals = $this->database->selectOne(<<<'SQL'
            SELECT
                coalesce(sum(round(l.debit, 2) - round(l.credit, 2)) FILTER (WHERE e.entry_date < ?), 0)::numeric(20,2)::text AS opening_balance,
                coalesce(sum(round(l.debit, 2)) FILTER (WHERE e.entry_date >= ?), 0)::numeric(20,2)::text AS debit,
                coalesce(sum(round(l.credit, 2)) FILTER (WHERE e.entry_date >= ?), 0)::numeric(20,2)::text AS credit,
                coalesce(sum(round(l.debit, 2) - round(l.credit, 2)), 0)::numeric(20,2)::text AS closing_balance,
                (
                    coalesce(sum(round(l.debit, 2)) FILTER (WHERE e.entry_date >= ?), 0) = coalesce(sum(round(l.credit, 2)) FILTER (WHERE e.entry_date >= ?), 0)
                    AND coalesce(sum(round(l.debit, 2) - round(l.credit, 2)) FILTER (WHERE e.entry_date < ?), 0) = 0
                    AND coalesce(sum(round(l.debit, 2) - round(l.credit, 2)), 0) = 0
                ) AS balanced
            FROM apollo_finance_entries e
            JOIN accounts_account_moves m ON m.id = e.move_id AND m.company_id = ?
            JOIN accounts_account_move_lines l ON l.move_id = m.id AND l.company_id = m.company_id
            WHERE e.operator_id = ?
              AND e.entry_date <= ?
              AND (?::text IS NULL OR e.branch_id = ?)
            SQL, [$from, $from, $from, $from, $from, $from, $companyId, $operatorId, $to, $branchId, $branchId]);

        return [
            'rows' => array_map(static fn (stdClass $row): array => [
                'account' => [
                    'role' => $row->account_role,
                    'code' => $row->account_code,
                    'name' => $row->account_name,
                ],
                'opening_balance' => $row->opening_balance,
                'debit'           => $row->debit,
                'credit'          => $row->credit,
                'closing_balance' => $row->closing_balance,
            ], $rows),
            'totals' => [
                'opening_balance' => $totals->opening_balance,
                'debit'           => $totals->debit,
                'credit'          => $totals->credit,
                'closing_balance' => $totals->closing_balance,
            ],
            'balanced' => (bool) $totals->balanced,
        ];
    }

    public function countExportLines(int $companyId, string $operatorId, ?string $branchId, string $from, string $to, ?string $journal): int
    {
        return (int) $this->database->scalar(<<<'SQL'
            SELECT count(*)
            FROM apollo_finance_entries e
            JOIN accounts_account_moves m ON m.id = e.move_id AND m.company_id = ?
            JOIN accounts_account_move_lines l ON l.move_id = m.id AND l.company_id = m.company_id
            WHERE e.operator_id = ?
              AND e.entry_date >= ?
              AND e.entry_date <= ?
              AND (?::text IS NULL OR e.branch_id = ?)
              AND (?::text IS NULL OR e.journal = ?)
            SQL, [$companyId, $operatorId, $from, $to, $branchId, $branchId, $journal, $journal]);
    }

    public function streamExportLines(int $companyId, string $operatorId, ?string $branchId, string $from, string $to, ?string $journal, int $chunkSize, callable $onChunk): void
    {
        $cursorDate = null;
        $cursorNumber = null;
        $cursorLineId = null;

        while (true) {
            $rows = $this->database->select(<<<'SQL'
                SELECT e.number, e.entry_date::text AS entry_date, e.journal, e.branch_id,
                    m.reference AS description, a.code AS account_code, a.name AS account_name,
                    l.name AS label, round(l.debit, 2)::numeric(20,2)::text AS debit, round(l.credit, 2)::numeric(20,2)::text AS credit,
                    e.currency, round(l.amount_currency, 2)::numeric(20,2)::text AS amount, e.rate::text AS rate,
                    l.id AS line_id
                FROM apollo_finance_entries e
                JOIN accounts_account_moves m ON m.id = e.move_id AND m.company_id = ?
                JOIN accounts_account_move_lines l ON l.move_id = m.id AND l.company_id = m.company_id
                JOIN accounts_accounts a ON a.id = l.account_id
                WHERE e.operator_id = ?
                  AND e.entry_date >= ?
                  AND e.entry_date <= ?
                  AND (?::text IS NULL OR e.branch_id = ?)
                  AND (?::text IS NULL OR e.journal = ?)
                  AND (?::date IS NULL OR (e.entry_date, e.number, l.id) > (?::date, ?::text, ?::bigint))
                ORDER BY e.entry_date ASC, e.number ASC, l.id ASC
                LIMIT ?
                SQL, [$companyId, $operatorId, $from, $to, $branchId, $branchId, $journal, $journal, $cursorDate, $cursorDate, $cursorNumber, $cursorLineId, $chunkSize]);

            if ($rows === []) {
                break;
            }

            $onChunk(array_map(static fn (stdClass $row): array => [
                'number'       => $row->number,
                'entry_date'   => $row->entry_date,
                'journal'      => $row->journal,
                'branch_id'    => $row->branch_id,
                'description'  => (string) ($row->description ?? ''),
                'account_code' => $row->account_code,
                'account_name' => $row->account_name,
                'label'        => (string) ($row->label ?? ''),
                'debit'        => $row->debit,
                'credit'       => $row->credit,
                'currency'     => $row->currency,
                'amount'       => $row->amount,
                'rate'         => $row->rate,
            ], $rows));

            if (count($rows) < $chunkSize) {
                break;
            }

            $last = $rows[array_key_last($rows)];
            $cursorDate = $last->entry_date;
            $cursorNumber = $last->number;
            $cursorLineId = (int) $last->line_id;
        }
    }

    /** AureusERP recomputes the move while posting it, so what was stored is compared with what was asked. */
    private function verify(int $moveId, string $number, LedgerPosting $posting): void
    {
        $stored = $this->read($posting->companyId, [$moveId])[$moveId] ?? null;
        $move = Move::query()->findOrFail($moveId);
        $expected = array_map(static fn (array $line): array => [$line['account_id'], $line['label'],
            Cents::format($line['debit']), Cents::format($line['credit']), Cents::format($line['amount'])], $posting->lines);
        $actual = array_map(static fn (array $line): array => [$line['account_id'], $line['label'], $line['debit'], $line['credit'], $line['amount']],
            $stored['lines'] ?? []);
        if ($actual !== $expected || $stored['number'] !== $number || $move->getAttribute('state') !== MoveState::POSTED
            || (int) $move->getAttribute('journal_id') !== $posting->journalId
            || (new DateTimeImmutable((string) $move->getAttribute('date')))->format('Y-m-d') !== $posting->date) {
            throw new RuntimeException('The ledger did not store the requested entry.');
        }
    }
}
