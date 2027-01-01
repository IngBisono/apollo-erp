<?php

declare(strict_types=1);

use Apollo\Finance\Application\Entries;
use Apollo\Finance\Application\EntryStore;
use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\FinanceOperations;
use Apollo\Finance\Application\Ledger;
use Apollo\Finance\Application\LedgerPosting;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\EntriesExport;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Finance\Infrastructure\Aureus\BoundCompanyContext;
use Apollo\Identity\Contracts\AccessDenied;
use Illuminate\Support\Facades\DB;
use Symfony\Component\Process\Process;
use Webkul\Account\AccountManager;
use Webkul\Account\Enums\DisplayType;
use Webkul\Account\Enums\MoveState;
use Webkul\Account\Enums\MoveType;
use Webkul\Account\Models\Move;
use Webkul\Account\Models\MoveLine;

// Trial balance and CSV export: independent sum in DOP/USD, opening balance, range bounds, branch/operator isolation,
// permissions, RFC 4180 CSV with dangerous payloads, line limit (under 128 MB), audit privacy and idempotency.
// Wrapped in a closure so no local variable collides with the other files included by integration.php.
(static function () use (
    $app,
    $as,
    $branchA,
    $branchB,
    $clock,
    $entries,
    $member,
    $post,
    $user,
    $uuid,
): void {
    // treasury.php leaves branch-b's DOP cash box closed through 24 December 2031.
    $clock->day = '2031-12-26';

    // Reference calculation directly from sealed Apollo lines in PostgreSQL, completely independent of AureusLedger::trialBalance.
    $independentTrialBalance = static function (string $operator, ?string $branchId, string $from, string $to): array {
        $rows = DB::select(<<<'SQL'
            SELECT a.id AS account_id, fa.role AS account_role, a.code AS account_code, a.name AS account_name,
                e.entry_date::text AS entry_date, round(l.debit, 2)::text AS debit, round(l.credit, 2)::text AS credit
            FROM apollo_finance_entries e
            JOIN accounts_account_move_lines l ON l.move_id = e.move_id
            JOIN accounts_accounts a ON a.id = l.account_id
            LEFT JOIN apollo_finance_accounts fa ON fa.operator_id = e.operator_id AND fa.account_id = a.id
            WHERE e.operator_id = ?
              AND e.entry_date <= ?
              AND (?::text IS NULL OR e.branch_id = ?)
            ORDER BY e.entry_date, e.number, l.id
            SQL, [$operator, $to, $branchId, $branchId]);

        $accounts = [];
        $totOpening = 0;
        $totDebit = 0;
        $totCredit = 0;
        $totClosing = 0;
        foreach ($rows as $row) {
            $id = (int) $row->account_id;
            $accounts[$id] ??= [
                'account'         => ['role' => $row->account_role, 'code' => $row->account_code, 'name' => $row->account_name],
                'opening_balance' => 0,
                'debit'           => 0,
                'credit'          => 0,
                'closing_balance' => 0,
            ];
            $d = Cents::parse($row->debit);
            $c = Cents::parse($row->credit);
            if ($row->entry_date < $from) {
                $accounts[$id]['opening_balance'] += $d - $c;
                $totOpening += $d - $c;
            } else {
                $accounts[$id]['debit'] += $d;
                $accounts[$id]['credit'] += $c;
                $totDebit += $d;
                $totCredit += $c;
            }
            $accounts[$id]['closing_balance'] += $d - $c;
            $totClosing += $d - $c;
        }
        $accounts = array_values(array_filter($accounts, static fn (array $row): bool => $row['opening_balance'] !== 0 || $row['debit'] !== 0 || $row['credit'] !== 0 || $row['closing_balance'] !== 0));
        usort($accounts, static fn (array $a, array $b): int => [$a['account']['code'] === null ? 1 : 0, $a['account']['code'] ?? '', $a['account']['name']]
            <=> [$b['account']['code'] === null ? 1 : 0, $b['account']['code'] ?? '', $b['account']['name']]);

        return [
            'from'     => $from,
            'to'       => $to,
            'currency' => 'DOP',
            'rows'     => array_map(static fn (array $row): array => [
                'account'         => $row['account'],
                'opening_balance' => Cents::format($row['opening_balance']),
                'debit'           => Cents::format($row['debit']),
                'credit'          => Cents::format($row['credit']),
                'closing_balance' => Cents::format($row['closing_balance']),
            ], $accounts),
            'totals' => [
                'opening_balance' => Cents::format($totOpening),
                'debit'           => Cents::format($totDebit),
                'credit'          => Cents::format($totCredit),
                'closing_balance' => Cents::format($totClosing),
            ],
            'balanced' => $totDebit === $totCredit && $totOpening === 0 && $totClosing === 0,
        ];
    };

    // Post entries with commas, quotes, accents, and formula payloads across DOP, USD, and branches.
    $post->post($uuid(), new EntryDraft(
        'sales',
        BusinessDate::on('2031-12-05'),
        'USD',
        '=SUM(A1:A2), "Cliente ÁÉÍÓÚÑ"',
        [
            EntryLine::debit('receivable', '12.34', '+Concepto, "peligroso"'),
            EntryLine::credit('income', '12.34', '@Etiqueta de ingreso'),
        ],
        'branch-a',
    ));
    $post->post($uuid(), new EntryDraft(
        'general',
        BusinessDate::on('2031-12-26'),
        'DOP',
        '-Saldo de prueba, con coma y tilde: Ñandú',
        [
            EntryLine::debit('receivable', '45.67', 'Cargo en cuenta por cobrar'),
            EntryLine::credit('income', '45.67', 'Ingreso regular'),
        ],
        'branch-b',
    ));
    // Also seal an entry directly in the ledger carrying embedded newlines, tabs, and CR to verify RFC 4180 + neutralization from SQL.
    $companyId = (int) DB::table('apollo_finance_books')->where('operator_id', OPERATOR)->value('company_id');
    $multilineMove = BoundCompanyContext::during($companyId, static function () use ($companyId, $user): int {
        $journalId = (int) DB::table('apollo_finance_journals')->where('operator_id', OPERATOR)->where('role', 'general')->value('journal_id');
        $currencyId = (int) DB::table('currencies')->where('name', 'DOP')->value('id');
        $move = Move::query()->create([
            'move_type'   => MoveType::ENTRY,
            'state'       => MoveState::DRAFT,
            'journal_id'  => $journalId,
            'company_id'  => $companyId,
            'currency_id' => $currencyId,
            'creator_id'  => $user,
            'date'        => '2031-12-26',
            'name'        => 'DIA/2031/99901',
            'reference'   => "Línea 1, \"comillas\"\nLínea 2",
        ]);
        foreach ([
            ['receivable', '10.00', '0.00', '10.00', "\t-Con tab"],
            ['income', '0.00', '10.00', '-10.00', "\rRetorno inicial"],
        ] as [$role, $d, $c, $bal, $label]) {
            $accId = (int) DB::table('apollo_finance_accounts')->where('operator_id', OPERATOR)->where('role', $role)->value('account_id');
            MoveLine::query()->create([
                'move_id'         => $move->getKey(),
                'account_id'      => $accId,
                'name'            => $label,
                'display_type'    => DisplayType::PRODUCT,
                'currency_id'     => $currencyId,
                'creator_id'      => $user,
                'debit'           => $d,
                'credit'          => $c,
                'balance'         => $bal,
                'amount_currency' => $bal,
            ]);
        }
        $accounting = app()->make(AccountManager::class);
        $accounting->confirmMove($accounting->computeAccountMove($move->refresh()));

        return (int) $move->getKey();
    });
    DB::table('apollo_finance_entries')->insert([
        'operator_id' => OPERATOR,
        'id'          => $uuid(),
        'move_id'     => $multilineMove,
        'number'      => 'DIA/2031/99901',
        'journal'     => 'general',
        'branch_id'   => null,
        'entry_date'  => '2031-12-26',
        'currency'    => 'DOP',
        'rate_id'     => null,
        'rate'        => null,
    ]);

    // 1. Trial balance matches independent line sum across DOP & USD, opening balances (including income/cost), and boundaries.
    foreach ([
        ['2031-12-05', '2031-12-26'],
        ['2031-01-16', '2031-12-05'],
        ['2031-01-01', '2031-12-31'],
        ['2020-01-01', '2020-12-31'],
    ] as [$from, $to]) {
        $actual = $entries->trialBalance($from, $to);
        $expected = $independentTrialBalance(OPERATOR, null, $from, $to);
        check($actual === $expected, 'Trial balance matches independent line sum for '.$from.'..'.$to);
        check($actual['balanced'] === true && $actual['totals']['opening_balance'] === '0.00' && $actual['totals']['closing_balance'] === '0.00'
            && $actual['totals']['debit'] === $actual['totals']['credit'], 'Trial balance totals balance for '.$from.'..'.$to);
    }

    // Opening balance includes prior income/cost and excludes entries after `to`.
    $dec = $entries->trialBalance('2031-12-05', '2031-12-26');
    $incomeRow = array_values(array_filter($dec['rows'], static fn (array $r): bool => $r['account']['role'] === 'income'))[0] ?? null;
    check($incomeRow !== null && str_starts_with($incomeRow['opening_balance'], '-'), 'Income carries negative (credit) opening balance before from');
    $beforeDec = $entries->trialBalance('2031-12-01', '2031-12-04');
    $afterCheck = $entries->trialBalance('2031-12-05', '2031-12-05');
    check($beforeDec === $independentTrialBalance(OPERATOR, null, '2031-12-01', '2031-12-04'), 'Earlier range matches independent line sum');
    check($afterCheck === $independentTrialBalance(OPERATOR, null, '2031-12-05', '2031-12-05'), 'Entries after `to` (2031-12-26) are excluded');
    $emptyRange = $entries->trialBalance('2020-01-01', '2020-12-31');
    check(DB::table('apollo_finance_entries')->where('operator_id', OPERATOR)->where('entry_date', '<=', '2020-12-31')->doesntExist()
        && $emptyRange['rows'] === [] && $emptyRange['totals']['debit'] === '0.00' && $emptyRange['totals']['credit'] === '0.00'
        && $emptyRange['balanced'] === true, 'Empty range has zero rows and debits/credits');

    // Range validation.
    fails(fn () => $entries->trialBalance('2031-12-06', '2031-12-05'), InvalidArgumentException::class);

    // 2. Branch scope, other operator isolation, and permissions.
    check($as($branchA, fn () => $entries->trialBalance('2031-12-05', '2031-12-26'))
        === $independentTrialBalance(OPERATOR, 'branch-a', '2031-12-05', '2031-12-26'), 'Branch-a trial balance matches branch-a lines only');
    check($as($branchB, fn () => $entries->trialBalance('2031-12-05', '2031-12-26'))
        === $independentTrialBalance(OPERATOR, 'branch-b', '2031-12-05', '2031-12-26'), 'Branch-b trial balance matches branch-b lines only');
    check($as($member(OTHER_OPERATOR), fn () => $entries->trialBalance('2031-01-01', '2031-12-31'))
        === $independentTrialBalance(OTHER_OPERATOR, null, '2031-01-01', '2031-12-31'), 'Other operator sees only its own');
    fails(fn () => $as($member(OPERATOR, null, ['reservations.view']), fn () => $entries->trialBalance('2031-12-05', '2031-12-26')), AccessDenied::class);
    check($as($member(OPERATOR, null, ['finance.view']), fn () => $entries->trialBalance('2031-12-05', '2031-12-26')) === $dec, 'finance.view is enough');

    // Unbalanced ledger detection (never hidden).
    $unbalancedEntries = new Entries(
        $app->make(FinanceOperations::class),
        $app->make(EntryStore::class),
        new class($app->make(Ledger::class)) implements Ledger
        {
            public function __construct(private Ledger $inner) {}

            public function post(LedgerPosting $posting): array
            {
                return $this->inner->post($posting);
            }

            public function read(int $companyId, array $moveIds): array
            {
                return $this->inner->read($companyId, $moveIds);
            }

            public function trialBalance(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array
            {
                return [
                    'rows' => [['account' => ['role' => 'cash_dop', 'code' => '1101', 'name' => 'Caja DOP'],
                        'opening_balance' => '0.00', 'debit' => '100.00', 'credit' => '90.00', 'closing_balance' => '10.00']],
                    'totals'   => ['opening_balance' => '0.00', 'debit' => '100.00', 'credit' => '90.00', 'closing_balance' => '10.00'],
                    'balanced' => false,
                ];
            }

            public function incomeStatement(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array
            {
                return $this->inner->incomeStatement($companyId, $operatorId, $branchId, $from, $to);
            }

            public function balanceSheet(int $companyId, string $operatorId, ?string $branchId, string $asOf): array
            {
                return $this->inner->balanceSheet($companyId, $operatorId, $branchId, $asOf);
            }

            public function cashFlow(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array
            {
                return $this->inner->cashFlow($companyId, $operatorId, $branchId, $from, $to);
            }

            public function streamExportLines(int $companyId, string $operatorId, ?string $branchId, string $from, string $to, ?string $journal, int $chunkSize, callable $onChunk): void {}
        },
    );
    check($unbalancedEntries->trialBalance('2031-12-05', '2031-12-26')['balanced'] === false, 'Unbalanced flag is surfaced');

    // 3. CSV export: BOM, RFC 4180, Spanish headers, order, dangerous payloads, numeric negative amount, filters, audit & idempotency.
    $collectCsv = static function (array $export): string {
        $buffer = '';
        ($export['stream'])(static function (string $chunk) use (&$buffer): void {
            $buffer .= $chunk;
        });

        return $buffer;
    };
    $parseCsv = static function (string $raw): array {
        check(str_starts_with($raw, EntriesExport::BOM), 'CSV starts with UTF-8 BOM');
        $body = substr($raw, strlen(EntriesExport::BOM));
        $fp = fopen('php://temp', 'r+');
        fwrite($fp, $body);
        rewind($fp);
        $rows = [];
        while (($row = fgetcsv($fp, escape: '')) !== false) {
            $rows[] = $row;
        }
        fclose($fp);

        return $rows;
    };

    $exportId = $uuid();
    $export = $entries->export($exportId, ['from' => '2031-12-05', 'to' => '2031-12-26']);
    $csvRaw = $collectCsv($export);
    $csvRows = $parseCsv($csvRaw);
    check($csvRows[0] === EntriesExport::HEADERS, 'CSV headers in Spanish');
    check(count($csvRows) - 1 === $export['line_count'] && $export['line_count'] >= 4 && $export['size'] === strlen($csvRaw), 'CSV line count and byte size match export');
    check(str_contains($csvRaw, "\"'=SUM(A1:A2), \"\"Cliente ÁÉÍÓÚÑ\"\"\""), 'Commas, quotes, accents and = neutralized');
    check(str_contains($csvRaw, "\"Línea 1, \"\"comillas\"\"\nLínea 2\""), 'Multiline description preserved in RFC 4180 quotes');
    check(str_contains($csvRaw, "\"'+Concepto, \"\"peligroso\"\"\""), 'Leading + neutralized');
    check(str_contains($csvRaw, "'@Etiqueta de ingreso"), 'Leading @ neutralized');
    check(str_contains($csvRaw, "\"'-Saldo de prueba, con coma y tilde: Ñandú\""), 'Leading - text neutralized');
    check(str_contains($csvRaw, "'\t-Con tab"), 'Leading tab neutralized');
    check(str_contains($csvRaw, "\"'\rRetorno inicial\""), 'Leading CR neutralized');
    check(str_contains($csvRaw, ',USD,-12.34,70.00000000'), 'Negative currency amount remains numeric');

    // Audit records actor, filters and line count, never descriptions or customer names.
    $audit = DB::table('apollo_finance_operations')->where('operator_id', OPERATOR)->where('operation_id', $exportId)->first();
    check($audit !== null && $audit->entity === 'entries_export' && $audit->action === 'exported', 'Audit record created');
    $auditAfter = json_decode($audit->after, true, flags: JSON_THROW_ON_ERROR);
    check($auditAfter == [
        'revision'   => 1,
        'from'       => '2031-12-05',
        'to'         => '2031-12-26',
        'journal'    => null,
        'branch_id'  => null,
        'line_count' => $export['line_count'],
    ] && count($auditAfter) === 6, 'Audit stores filters and line count only');
    check(! str_contains($audit->after, 'Cliente') && ! str_contains($audit->after, 'Ñandú'), 'Audit omits entry descriptions');

    // Idempotent replay with same operation_id does not add a second audit row; conflict rejects changed filters or actor.
    $beforeOps = DB::table('apollo_finance_operations')->count();
    $replay = $entries->export($exportId, ['from' => '2031-12-05', 'to' => '2031-12-26']);
    check($replay['size'] === strlen($csvRaw) && $collectCsv($replay) === $csvRaw && DB::table('apollo_finance_operations')->count() === $beforeOps, 'Replay returns identical CSV without extra audit');
    fails(fn () => $entries->export($exportId, ['from' => '2031-12-05', 'to' => '2031-12-26', 'journal' => 'sales']), FinanceConflict::class);
    fails(fn () => $as($member(OPERATOR, null, ['finance.view'], $uuid()), fn () => $entries->export($exportId, ['from' => '2031-12-05', 'to' => '2031-12-26'])), FinanceConflict::class);

    // Journal filter, branch scope, and denied permissions.
    $salesCsv = $parseCsv($collectCsv($entries->export($uuid(), ['from' => '2031-12-05', 'to' => '2031-12-26', 'journal' => 'sales'])));
    check(count($salesCsv) >= 3 && count(array_unique(array_column(array_slice($salesCsv, 1), 2))) === 1 && $salesCsv[1][2] === 'Ventas', 'Journal filter restricts CSV');
    $branchACsv = $parseCsv($collectCsv($as($branchA, fn () => $entries->export($uuid(), ['from' => '2031-12-05', 'to' => '2031-12-26']))));
    check(array_unique(array_column(array_slice($branchACsv, 1), 3)) === ['branch-a'], 'Branch-a export contains only branch-a lines');
    $otherRaw = $collectCsv($as($member(OTHER_OPERATOR), fn () => $entries->export($uuid(), ['from' => '2031-12-05', 'to' => '2031-12-26'])));
    $otherCsv = $parseCsv($otherRaw);
    $operatorNumbers = array_unique(array_column(array_slice($csvRows, 1), 0));
    $otherNumbers = array_unique(array_column(array_slice($otherCsv, 1), 0));
    check(array_intersect($operatorNumbers, $otherNumbers) === [] && ! str_contains($otherRaw, 'Cliente'), 'Other operator export sees none of OPERATOR entries');
    fails(fn () => $as($member(OPERATOR, null, ['reservations.view']), fn () => $entries->export($uuid(), ['from' => '2031-12-05', 'to' => '2031-12-26'])), AccessDenied::class);
    fails(fn () => $entries->export($uuid(), ['from' => '2031-01-01', 'to' => '2032-01-02']), InvalidArgumentException::class);

    // Mid-export failure on the second chunk delivers no file and records no audit.
    $sampleRow = [
        'number'      => 'VEN/2031/00001', 'entry_date' => '2031-12-05', 'journal' => 'sales', 'branch_id' => 'branch-a',
        'description' => 'Primer bloque', 'account_code' => '4101', 'account_name' => 'Ingresos',
        'label'       => 'Detalle', 'debit' => '0.00', 'credit' => '10.00', 'currency' => 'DOP', 'amount' => '-10.00', 'rate' => null,
    ];
    $failingEntries = new Entries(
        $app->make(FinanceOperations::class),
        $app->make(EntryStore::class),
        new class($app->make(Ledger::class), $sampleRow) implements Ledger
        {
            public function __construct(private Ledger $inner, private array $sampleRow) {}

            public function post(LedgerPosting $posting): array
            {
                return $this->inner->post($posting);
            }

            public function read(int $companyId, array $moveIds): array
            {
                return $this->inner->read($companyId, $moveIds);
            }

            public function trialBalance(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array
            {
                return $this->inner->trialBalance($companyId, $operatorId, $branchId, $from, $to);
            }

            public function incomeStatement(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array
            {
                return $this->inner->incomeStatement($companyId, $operatorId, $branchId, $from, $to);
            }

            public function balanceSheet(int $companyId, string $operatorId, ?string $branchId, string $asOf): array
            {
                return $this->inner->balanceSheet($companyId, $operatorId, $branchId, $asOf);
            }

            public function cashFlow(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array
            {
                return $this->inner->cashFlow($companyId, $operatorId, $branchId, $from, $to);
            }

            public function streamExportLines(int $companyId, string $operatorId, ?string $branchId, string $from, string $to, ?string $journal, int $chunkSize, callable $onChunk): void
            {
                $onChunk([$this->sampleRow, $this->sampleRow]);
                throw new RuntimeException('Simulated ledger failure on second chunk');
            }
        },
    );
    $failId = $uuid();
    $beforeOps = DB::table('apollo_finance_operations')->count();
    fails(fn () => $failingEntries->export($failId, ['from' => '2031-12-05', 'to' => '2031-12-26']), RuntimeException::class);
    check(DB::table('apollo_finance_operations')->count() === $beforeOps
        && DB::table('apollo_finance_operations')->where('operation_id', $failId)->doesntExist(), 'Failed chunk leaves no audit record');

    // Exact line limit passes with matching line_count; one more rejects with export_too_large and leaves no audit record.
    $exactExportId = $uuid();
    $exactEntries = new Entries(
        $app->make(FinanceOperations::class),
        $app->make(EntryStore::class),
        $app->make(Ledger::class),
        maxExportLines: $export['line_count'],
    );
    $exactExport = $exactEntries->export($exactExportId, ['from' => '2031-12-05', 'to' => '2031-12-26']);
    $exactCsvRows = $parseCsv($collectCsv($exactExport));
    check($exactExport['line_count'] === $export['line_count'] && count($exactCsvRows) - 1 === $exactExport['line_count'], 'Exact PostgreSQL limit passes');

    $oneLessEntries = new Entries(
        $app->make(FinanceOperations::class),
        $app->make(EntryStore::class),
        $app->make(Ledger::class),
        maxExportLines: $export['line_count'] - 1,
    );
    $beforeOps = DB::table('apollo_finance_operations')->count();
    try {
        $oneLessEntries->export($uuid(), ['from' => '2031-12-05', 'to' => '2031-12-26']);
        check(false, 'Expected FinanceConflict for exceeded export line limit');
    } catch (FinanceConflict $conflict) {
        check($conflict->errorCode === FinanceConflict::EXPORT_TOO_LARGE, 'Export line limit conflict code');
    }
    check(DB::table('apollo_finance_operations')->count() === $beforeOps, 'Rejected export records nothing');

    // Also verify chunk boundary: exact 2-line limit passes across chunks, 2 + 1 rejects on chunk 2 without continuing.
    $chunkBoundaryLedger = static fn (int $secondChunkCount): Ledger => new class($app->make(Ledger::class), $sampleRow, $secondChunkCount) implements Ledger
    {
        public function __construct(private Ledger $inner, private array $sampleRow, private int $secondChunkCount) {}

        public function post(LedgerPosting $posting): array
        {
            return $this->inner->post($posting);
        }

        public function read(int $companyId, array $moveIds): array
        {
            return $this->inner->read($companyId, $moveIds);
        }

        public function trialBalance(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array
        {
            return $this->inner->trialBalance($companyId, $operatorId, $branchId, $from, $to);
        }

        public function incomeStatement(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array
        {
            return $this->inner->incomeStatement($companyId, $operatorId, $branchId, $from, $to);
        }

        public function balanceSheet(int $companyId, string $operatorId, ?string $branchId, string $asOf): array
        {
            return $this->inner->balanceSheet($companyId, $operatorId, $branchId, $asOf);
        }

        public function cashFlow(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array
        {
            return $this->inner->cashFlow($companyId, $operatorId, $branchId, $from, $to);
        }

        public function streamExportLines(int $companyId, string $operatorId, ?string $branchId, string $from, string $to, ?string $journal, int $chunkSize, callable $onChunk): void
        {
            $onChunk([$this->sampleRow, $this->sampleRow]);
            if ($this->secondChunkCount > 0) {
                $onChunk(array_fill(0, $this->secondChunkCount, $this->sampleRow));
            }
        }
    };
    $exactTwo = (new Entries($app->make(FinanceOperations::class), $app->make(EntryStore::class), $chunkBoundaryLedger(0), maxExportLines: 2))
        ->export($uuid(), ['from' => '2031-12-05', 'to' => '2031-12-26']);
    check($exactTwo['line_count'] === 2 && count($parseCsv($collectCsv($exactTwo))) - 1 === 2, 'Exact limit on chunked Ledger passes');
    $beforeOps = DB::table('apollo_finance_operations')->count();
    try {
        (new Entries($app->make(FinanceOperations::class), $app->make(EntryStore::class), $chunkBoundaryLedger(1), maxExportLines: 2))
            ->export($uuid(), ['from' => '2031-12-05', 'to' => '2031-12-26']);
        check(false, 'Expected FinanceConflict for one line over limit');
    } catch (FinanceConflict $conflict) {
        check($conflict->errorCode === FinanceConflict::EXPORT_TOO_LARGE, 'One line over limit rejects immediately');
    }
    check(DB::table('apollo_finance_operations')->count() === $beforeOps, 'Chunk boundary rejection records nothing');

    // Real Entries::export memory verification for 50,000 lines in chunks under a strict 128M PHP process limit.
    $root = dirname(__DIR__, 2);
    $memScript = <<<'PHP'
<?php
$loader = require $argv[1].'/vendor/autoload.php';
$loader->addPsr4('Apollo\\Finance\\', $argv[2].'/modules/Apollo/Finance/src');
$loader->addPsr4('Apollo\\Identity\\Contracts\\', $argv[2].'/modules/Apollo/Identity/src/Contracts');

use Apollo\Finance\Application\Entries;
use Apollo\Finance\Application\EntryStore;
use Apollo\Finance\Application\FinanceOperation;
use Apollo\Finance\Application\FinanceOperations;
use Apollo\Finance\Application\Ledger;
use Apollo\Finance\Application\LedgerPosting;
use Apollo\Finance\Application\OperationLog;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;

$actor = new AuthorizedActor(1, '00000000-0000-4000-8000-000000000001', 'operator-mem', 'branch-a', FinanceOperations::VIEW);
$access = new class($actor) implements OperatorAccess {
    public function __construct(private AuthorizedActor $actor) {}
    public function authorizeAny(array $capabilities): AuthorizedActor { return $this->actor; }
};
$names = new class implements ActorNames {
    public function lookup(array $userIds): array { return []; }
};
$log = new class implements OperationLog {
    public ?array $audited = null;
    public function atomic(string $operator, string $operationId, callable $work): array { return $work(); }
    public function previous(string $operator, string $operationId): ?array { return null; }
    public function record(AuthorizedActor $actor, FinanceOperation $operation, ?array $before, array $after): void { $this->audited = $after; }
    public function history(string $operator, string $entity, string $entityId, int $page): array { return ['data' => [], 'page' => $page, 'has_more' => false]; }
};
$store = new class implements EntryStore {
    public function company(string $operator): ?int { return 1; }
    public function hasBranch(string $operator, string $branchId): bool { return true; }
    public function resolve(string $operator, ?string $branchId, string $journal, array $accounts): array { return ['journal_id' => 1, 'accounts' => []]; }
    public function seal(string $operator, array $entry): void {}
    public function find(string $operator, ?string $branchId, string $id): ?array { return null; }
    public function list(string $operator, ?string $branchId, array $filters, int $page): array { return ['data' => [], 'page' => $page, 'has_more' => false]; }
    public function accountRoles(string $operator): array { return []; }
};
$row = [
    'number' => 'VEN/2031/00001', 'entry_date' => '2031-12-05', 'journal' => 'sales', 'branch_id' => 'branch-a',
    'description' => 'Servicio sintético de prueba para medición de memoria', 'account_code' => '4101',
    'account_name' => 'Ingresos por servicios', 'label' => 'Traslado privado', 'debit' => '0.00',
    'credit' => '6150.00', 'currency' => 'USD', 'amount' => '-100.00', 'rate' => '61.50000000',
];
$ledger = new class($row) implements Ledger {
    public function __construct(private array $row) {}
    public function post(LedgerPosting $posting): array { return ['move_id' => 1, 'number' => 'VEN/2031/00001']; }
    public function read(int $companyId, array $moveIds): array { return []; }
    public function trialBalance(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array { throw new LogicException; }
    public function incomeStatement(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array { throw new LogicException; }
    public function balanceSheet(int $companyId, string $operatorId, ?string $branchId, string $asOf): array { throw new LogicException; }
    public function cashFlow(int $companyId, string $operatorId, ?string $branchId, string $from, string $to): array { throw new LogicException; }
    public function streamExportLines(int $companyId, string $operatorId, ?string $branchId, string $from, string $to, ?string $journal, int $chunkSize, callable $onChunk): void {
        for ($chunk = 0; $chunk < 50; $chunk++) {
            $onChunk(array_fill(0, 1000, $this->row));
        }
    }
};

$service = new Entries(new FinanceOperations($access, $names, $log), $store, $ledger);
$export = $service->export('00000000-0000-4000-8000-000000000099', ['from' => '2031-12-01', 'to' => '2031-12-31']);
if ($export['line_count'] !== 50000 || ($log->audited['line_count'] ?? null) !== 50000) {
    exit(2);
}
$bytes = 0;
$lineFeeds = 0;
($export['stream'])(static function (string $chunk) use (&$bytes, &$lineFeeds): void {
    $bytes += strlen($chunk);
    $lineFeeds += substr_count($chunk, "\n");
});
if ($bytes !== $export['size'] || $lineFeeds !== 50001 || memory_get_peak_usage(true) >= 128 * 1024 * 1024) {
    exit(3);
}
echo memory_get_peak_usage(true);
PHP;
    $tmp = tempnam(sys_get_temp_dir(), 'apollo-export-mem-');
    file_put_contents($tmp, $memScript);
    try {
        $memProc = new Process([PHP_BINARY, '-d', 'memory_limit=128M', $tmp, $root.'/apps/core', $root], timeout: 30);
        $memProc->run();
        check($memProc->isSuccessful(), '50,000-line Entries::export path stays under 128 MB: '.$memProc->getErrorOutput());
    } finally {
        @unlink($tmp);
    }

    $clock->day = '2031-12-05';
})();
