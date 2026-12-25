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
