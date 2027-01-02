<?php

declare(strict_types=1);

use Apollo\Finance\Application\Applications;
use Apollo\Finance\Application\Approvals;
use Apollo\Finance\Application\BankReconciliations;
use Apollo\Finance\Application\CashClosings;
use Apollo\Finance\Application\CreditNoteDocuments;
use Apollo\Finance\Application\Deposits;
use Apollo\Finance\Application\Entries;
use Apollo\Finance\Application\ExchangeRates;
use Apollo\Finance\Application\Expenses;
use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\FinanceNotFound;
use Apollo\Finance\Application\InvoiceDocuments;
use Apollo\Finance\Application\Invoices;
use Apollo\Finance\Application\Payables;
use Apollo\Finance\Application\PaymentTerms;
use Apollo\Finance\Application\PaymentTermsCommand;
use Apollo\Finance\Application\Periods;
use Apollo\Finance\Application\PostEntry;
use Apollo\Finance\Application\ReceiptDocuments;
use Apollo\Finance\Application\Receipts;
use Apollo\Finance\Application\SupplierApplications;
use Apollo\Finance\Application\SupplierInvoices;
use Apollo\Finance\Domain\AccountingMonth;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\CashCount;
use Apollo\Finance\Domain\DepositDraft;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Finance\Domain\ExchangeRate;
use Apollo\Finance\Domain\ExpenseDraft;
use Apollo\Finance\Domain\FinanceClock;
use Apollo\Finance\Domain\InvoiceRequest;
use Apollo\Finance\Domain\PaymentTermsDraft;
use Apollo\Finance\Domain\ReceiptDraft;
use Apollo\Finance\Domain\SupplierInvoiceRequest;
use Apollo\Finance\Domain\TreasuryBox;
use Apollo\Finance\Infrastructure\Aureus\BoundCompanyContext;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Symfony\Component\Process\Process;
use Webkul\Account\AccountManager;
use Webkul\Account\Models\Move;
use Webkul\Account\Models\MoveLine;
use Webkul\Security\Models\User;

require dirname(__DIR__).'/identity/support.php';
require dirname(__DIR__).'/core/postgres-contention.php';
require __DIR__.'/support.php';
$app = require $root.'/apps/apollo/bootstrap.php';
$app->make(Kernel::class)->bootstrap();
set_time_limit(0);
set_exception_handler(function (Throwable $error): void {
    $site = basename($error->getFile()) === 'support.php' ? $error->getTrace()[0] : [];
    fwrite(STDERR, 'Finance fixture: '.$error::class.' at '.basename($site['file'] ?? $error->getFile()).':'.($site['line'] ?? $error->getLine())
        .' '.Str::limit($error->getMessage(), 600).PHP_EOL);
    exit(1);
});
check(str_starts_with((string) getenv('APOLLO_TEST_CONTAINER'), 'apollo-session-') &&
    DB::getDriverName() === 'pgsql' && DB::getDatabaseName() === 'apollo_session_test', 'Disposable PostgreSQL required');

const OPERATOR = 'operator-finance-fixture';
const OTHER_OPERATOR = 'operator-finance-other';
const WRITE = ['finance.view', 'finance.invoice', 'finance.receivable', 'finance.payable', 'finance.treasury'];

$input = isset($argv[1]) ? json_decode(file_get_contents('php://stdin'), true, flags: JSON_THROW_ON_ERROR) : [];
$user = $input['user'] ?? (int) User::withoutEvents(fn () => User::query()->forceCreate([
    'name'     => 'Synthetic finance actor', 'email' => Str::uuid().'@example.invalid',
    'password' => Hash::make(Str::random(32)), 'is_active' => true,
])->getKey());
$member = static fn (string $operator, ?string $branch = null, array $capabilities = WRITE, ?string $membership = null): AuthorizedActor => new AuthorizedActor($user,
    $membership ?? 'a518f09e-fe26-4bd0-90a9-be1262486371', $operator, $branch, $capabilities);
$session = new FinanceActor($member(OPERATOR));
$app->instance(OperatorAccess::class, $session);
// A day that the test chooses.
$app->instance(FinanceClock::class, $clock = new class($input['today'] ?? '2031-12-05') implements FinanceClock
{
    public function __construct(public string $day) {}

    public function today(): BusinessDate
    {
        return BusinessDate::on($this->day);
    }
});
$rates = $app->make(ExchangeRates::class);
$post = $app->make(PostEntry::class);
$entries = $app->make(Entries::class);
$periods = $app->make(Periods::class);
$approvals = $app->make(Approvals::class);
$as = function (AuthorizedActor $actor, callable $work) use ($session): mixed {
    $previous = $session->actor;
    $session->actor = $actor;
    try {
        return $work();
    } finally {
        $session->actor = $previous;
    }
};
$uuid = static fn (): string => (string) Str::uuid();
$sale = static fn (string $date, string $currency, string $amount, ?string $branch = null, string $journal = 'sales', string $debit = 'receivable'): EntryDraft => new EntryDraft($journal,
    BusinessDate::on($date), $currency, 'Venta sintética', [EntryLine::debit($debit, $amount, 'Total'), EntryLine::credit('income', $amount, 'Servicio')], $branch);

if (isset($argv[1])) {
    DB::select("SELECT set_config('application_name', ?, false)", [$input['connection']]);
    DB::statement("SET lock_timeout = '35s'");
    try {
        $result = match ($argv[1]) {
            'post'    => $post->post($input['id'], $sale($input['date'], $input['currency'], '100.00')),
            'propose' => $rates->propose($input['id'], BusinessDate::on($input['date']), new ExchangeRate('61')),
            'issue'   => $app->make(Invoices::class)->issue($input['id'], InvoiceRequest::ofServices(BusinessDate::on($input['date'] ?? '2031-01-15'), $input['services']), $input['fingerprint']),
            'receive' => $app->make(Receipts::class)->register($input['id'], new ReceiptDraft($input['agency'], null, $input['branch'] ?? 'branch-a', 'cash', 'DOP', '9.00', BusinessDate::on($input['date']), null)),
            'deposit' => $app->make(Deposits::class)->register($input['id'], new DepositDraft('branch-b', 'DOP', $input['amount'], BusinessDate::on($input['date']), 'Volante')),
            'expense' => $app->make(Expenses::class)->register($input['id'], new ExpenseDraft($input['branch'] ?? 'branch-a', $input['method'] ?? 'cash', 'DOP', $input['amount'], BusinessDate::on($input['date']), 'fuel', null, $input['recipient'] ?? 'Chofer de turno', null, $input['merchant'], $input['receipt_number'], null)),
            'match'   => $app->make(BankReconciliations::class)->close($input['id'], $input['reconciliation'], $input['revision']),
            'mark'    => $app->make(BankReconciliations::class)->revise($input['id'], $input['reconciliation'], $input['revision'], [], [], [$input['entry']]),
            'count'   => $app->make(CashClosings::class)->close($input['id'], new CashCount('branch-b', 'DOP', BusinessDate::on($input['date']), $input['amount'])),
            'explain' => $app->make(CashClosings::class)->requestAdjustment($input['id'], $input['closing'], 1, 'Motivo'),
            'bill'    => $app->make(SupplierInvoices::class)->register($input['id'], new SupplierInvoiceRequest($input['supplier'], $input['number'], BusinessDate::on($input['date']), 'DOP',
                $input['total'], $input['lines'], null)),
            'advance' => $as(new AuthorizedActor($input['payer'], $uuid(), OPERATOR, null, ['finance.treasury']),
                fn () => $app->make(SupplierApplications::class)->apply($uuid(), $input['payment'], $input['invoice'], $input['amount'])),
            'apply'      => $app->make(Applications::class)->apply($input['id'], $input['receipt'], $input['invoice'], $input['amount']),
            'print'      => ['pdf' => hash('sha256', $app->make(InvoiceDocuments::class)->download($input['id'], $input['invoice'])['pdf'])],
            'print-note' => ['pdf' => hash('sha256', $app->make(CreditNoteDocuments::class)->download($input['id'], $input['note'])['pdf'])],
            'receipt'    => ['pdf' => hash('sha256', $app->make(ReceiptDocuments::class)->download($input['id'], $input['receipt'])['pdf'])],
            // What the reservation module does to its row while cancelling.
            'cancel' => ['updated' => DB::table('apollo_reservations')->where('id', $input['id'])->update(['status' => 'cancelled', 'status_reason' => 'Motivo', 'revision' => DB::raw('revision + 1')])],
            'close'  => $periods->close($uuid(), $input['id'], $input['revision']),
            'decide' => $as(new AuthorizedActor($input['decider'], $uuid(), OPERATOR, null, ['approvals.manager']),
                fn () => $approvals->decide($uuid(), $input['id'], 1, true)),
            'revise' => $rates->revise($uuid(), $input['id'], 2, new ExchangeRate('61')),
            'terms'  => $app->make(PaymentTerms::class)->save(new PaymentTermsCommand($input['id'], $input['revision'], new PaymentTermsDraft(30, []))),
        };
    } catch (FinanceConflict) {
        $result = ['conflict' => true];
    }
    echo json_encode($result, JSON_THROW_ON_ERROR);
    exit;
}

/** The database refuses the change, whatever door it comes through. */
$frozen = function (callable $write): void {
    try {
        DB::transaction($write);
    } catch (Throwable $error) {
        check($error instanceof QueryException && $error->getCode() === '23514', 'Unexpected refusal: '.$error::class.' '.$error->getMessage());

        return;
    }
    check(false, 'A sealed record changed');
};
$ledgerState = static fn (): array => [
    DB::table('accounts_account_moves')->count(), DB::table('accounts_account_move_lines')->count(), DB::table('apollo_finance_entries')->count(),
    DB::table('apollo_finance_operations')->count(), DB::table('sequences')->orderBy('id')->get()->toJson(),
];

// An empty module can be rolled back and installed again.
$migrations = array_reverse(glob($root.'/modules/Apollo/Finance/database/migrations/*.php') ?: []);
$tables = array_column(DB::select("SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'apollo_finance_%' ORDER BY tablename"), 'tablename');
$evidence = static fn (): array => array_map(static fn (string $table): int => DB::table($table)->count(),
    [...$tables, 'accounts_account_moves', 'accounts_account_move_lines']);
foreach ($migrations as $file) {
    (require $file)->down();
}
check(DB::selectOne("SELECT count(*) AS total FROM pg_tables WHERE tablename LIKE 'apollo_finance_%'")->total === 0, 'Rolled back');
foreach (array_reverse($migrations) as $file) {
    (require $file)->up();
}

$refuses = static function (string $file) use ($evidence): void {
    $counts = $evidence();
    try {
        (require $file)->down();
    } catch (QueryException $error) {
        check(str_contains($error->getMessage(), 'Cannot roll back'), $error->getMessage());
        check($evidence() === $counts, basename($file).' keeps its data');

        return;
    }
    check(false, basename($file).' must refuse to roll back');
};

// Catalog: explicit, idempotent and tied to one company in pesos.
$company = financeCompany('Synthetic finance company', 'DOP');
$otherCompany = financeCompany('Synthetic other finance company', 'DOP');
$dollars = financeCompany('Synthetic dollar company', 'USD');
$provision = function (string $operator, int $company, array $branches): int {
    config(['apollo.operator_id' => $operator]);

    return Artisan::call('apollo:finance:provision', ['company' => (string) $company, '--branch' => $branches]);
};
fails(fn () => $post->post($uuid(), $sale('2031-01-15', 'DOP', '1.00')), FinanceConflict::class);
check($provision(OPERATOR, $dollars, []) === 1, 'A dollar company has no peso ledger');
check($provision(OPERATOR, $company, ['Sucursal 1']) === 1 && DB::table('apollo_finance_books')->doesntExist(), 'Invalid branch');
check($provision(OPERATOR, $company, ['branch-a']) === 0 && $provision(OTHER_OPERATOR, $otherCompany, ['branch-a']) === 0, 'Provisioned: '.Artisan::output());
$catalog = fn (): array => [DB::table('accounts_accounts')->count(), DB::table('accounts_journals')->count(),
    DB::table('apollo_finance_accounts')->where('operator_id', OPERATOR)->count(), DB::table('apollo_finance_journals')->where('operator_id', OPERATOR)->count()];
$before = $catalog();
check($before === [36, 18, 18, 9], 'Minimum catalog: '.json_encode($before));
$refuses($migrations[array_key_last($migrations)]);
check($provision(OPERATOR, $company, ['branch-a']) === 0 && $catalog() === $before, 'Repeating creates nothing');
check($provision(OPERATOR, $company, ['branch-b']) === 0 && $catalog() === [40, 22, 22, 13], 'A new branch only adds its own');
check($provision(OTHER_OPERATOR, $company, []) === 1 && $provision(OPERATOR, $otherCompany, []) === 1, 'One ledger per operator and company');
$provisionings = static fn (): array => DB::table('apollo_finance_provisionings')->where('operator_id', OPERATOR)->orderBy('id')->get()
    ->map(static fn (stdClass $row): array => [...(array) $row, ...array_map(static fn (string $list): array => json_decode($list, true, flags: JSON_THROW_ON_ERROR),
        array_intersect_key((array) $row, array_flip(['branches', 'created_accounts', 'created_journals', 'changed_accounts'])))])->all();
$log = $provisionings();
check(array_map(static fn (array $row): array => [$row['branches'], count($row['created_accounts']), count($row['created_journals']), $row['changed_accounts']], $log)
    === [[['branch-a'], 18, 9, []], [['branch-b'], 4, 4, []]], 'Neither the repeated run nor the refused ones leave a record: '.json_encode($log));
check((int) $log[0]['company_id'] === $company && $log[0]['database_role'] === DB::selectOne('SELECT session_user AS role')->role
    && abs(time() - strtotime($log[0]['occurred_at'])) < 300, 'Company, database role and time');
check(in_array(['role' => 'cash_dop', 'branch_id' => 'branch-b', 'code' => '1101-BRANCH-B', 'name' => 'Caja DOP · branch-b'],
    array_map(static fn (array $account): array => array_merge(array_flip(['role', 'branch_id', 'code', 'name']), $account), $log[1]['created_accounts']), true), 'What each run created');
config(['apollo-finance.accounts.income.code' => '4999']);
check($provision(OPERATOR, $company, []) === 0 && DB::table('accounts_accounts')->where('code', '4999')->count() === 1, 'The accountant can renumber an account');
config(['apollo-finance.journals.sales.code' => 'XXX']);
check($provision(OPERATOR, $company, []) === 1, 'The code of a journal is fixed');
config(['apollo-finance.journals.sales.code' => 'VEN']);
$log = $provisionings();
check(count($log) === 3 && $log[2]['changed_accounts'] == [['role' => 'income', 'branch_id' => '', 'before' => ['code' => '4101'], 'after' => ['code' => '4999']]]
    && $log[2]['created_accounts'] === [] && $log[2]['created_journals'] === [], 'Before and after of what changed: '.json_encode($log[2] ?? null));
check(DB::table('accounts_accounts')->where('note', 'like', '%provisional%')->count() === 40, 'Every code is marked as provisional');

// Daily rate: one per day, approved apart, with history.
$rateId = $uuid();
$day = BusinessDate::on('2031-01-15');
$proposed = $rates->propose($rateId, $day, new ExchangeRate('58.98765432'));
check($proposed === ['id' => $rateId, 'rate_date' => '2031-01-15', 'currency' => 'USD', 'rate' => '58.98765432', 'status' => 'proposed', 'revision' => 1], 'Exact rate');
check($rates->propose($rateId, $day, new ExchangeRate('58.98765432')) == $proposed, 'The retry returns the first answer');
fails(fn () => $rates->propose($rateId, $day, new ExchangeRate('59')), FinanceConflict::class);
fails(fn () => $rates->propose($uuid(), $day, new ExchangeRate('59')), FinanceConflict::class);
fails(fn () => $as($member(OPERATOR, membership: $uuid()), fn () => $rates->propose($rateId, $day, new ExchangeRate('58.98765432'))), FinanceConflict::class);
fails(fn () => $post->post($uuid(), $sale('2031-01-15', 'USD', '100.00')), FinanceConflict::class);
$approval = $uuid();
$approved = $rates->approve($approval, $rateId, 1);
check($approved['status'] === 'approved' && $approved['revision'] === 2 && $rates->approve($approval, $rateId, 1) == $approved, 'Approved once');
fails(fn () => $rates->approve($uuid(), $rateId, 2), FinanceConflict::class);
fails(fn () => $rates->approve($uuid(), $rateId, 1), FinanceConflict::class);
check($rates->revise($uuid(), $rateId, 2, new ExchangeRate('59'))['status'] === 'proposed', 'A correction needs approval again');
$rates->revise($uuid(), $rateId, 3, new ExchangeRate('58.98765432'));
$rates->approve($uuid(), $rateId, 4);
$history = $rates->history($rateId, 1)['data'];
check(array_column($history, 'action') === ['approved', 'revised', 'revised', 'approved', 'proposed'] && $history[2]['after']['rate'] === '59.00000000'
    && $history[0]['actor_name'] === 'Synthetic finance actor', 'Complete history');
fails(fn () => $as($member(OTHER_OPERATOR), fn () => $rates->find($rateId)), FinanceNotFound::class);
fails(fn () => $as($member(OTHER_OPERATOR), fn () => $rates->revise($uuid(), $rateId, 5, new ExchangeRate('1'))), FinanceNotFound::class);
fails(fn () => $as($member(OPERATOR, 'branch-a'), fn () => $rates->approve($uuid(), $rateId, 5)), AccessDenied::class);
fails(fn () => $as($member(OPERATOR, null, ['finance.view']), fn () => $rates->approve($uuid(), $rateId, 5)), AccessDenied::class);

// Months: nothing is posted before opening one.
$state = $ledgerState();
fails(fn () => $post->post($uuid(), $sale('2031-01-15', 'DOP', '1.00')), FinanceConflict::class);
check($ledgerState() === $state, 'A date without a month leaves nothing behind');
$january = $uuid();
$opened = $periods->open($january, new AccountingMonth('2031-01'));
check($opened == ['id' => $january, 'month' => '2031-01', 'status' => 'open', 'revision' => 1]
    && $periods->open($january, new AccountingMonth('2031-01')) == $opened, 'Opened once');
fails(fn () => $periods->open($uuid(), new AccountingMonth('2031-01')), FinanceConflict::class);
fails(fn () => $as($member(OPERATOR, 'branch-a'), fn () => $periods->open($uuid(), new AccountingMonth('2031-02'))), AccessDenied::class);
fails(fn () => $as($member(OPERATOR, null, ['finance.view', 'finance.invoice']), fn () => $periods->close($uuid(), $january, 1)), AccessDenied::class);
fails(fn () => $as($member(OTHER_OPERATOR), fn () => $periods->close($uuid(), $january, 1)), FinanceNotFound::class);
foreach (['2031-03', '2031-12', '2032-01'] as $month) {
    $periods->open($uuid(), new AccountingMonth($month));
}
$as($member(OTHER_OPERATOR), fn () => $periods->open($uuid(), new AccountingMonth('2031-01')));

// Entries: pesos to the cent at the approved rate, and the number taken while posting.
$state = $ledgerState();
fails(fn () => $post->post($uuid(), $sale('2031-01-15', 'DOP', '1.00', null, 'unknown')), FinanceConflict::class);
fails(fn () => $post->post($uuid(), $sale('2031-01-15', 'DOP', '1.00', null, 'sales', 'cash_dop')), FinanceConflict::class);
fails(fn () => $post->post($uuid(), $sale('2031-01-15', 'DOP', '1.00', 'branch-a', 'cash_usd', 'cash_usd')), FinanceConflict::class);
fails(fn () => $post->post($uuid(), $sale('2031-01-16', 'USD', '1.00')), FinanceConflict::class);
// Sales is a shared journal: the branch must exist all the same.
fails(fn () => $post->post($uuid(), $sale('2031-01-15', 'DOP', '1.00', 'branch-z')), FinanceConflict::class);
check($ledgerState() === $state, 'A refused entry leaves nothing behind, not even a used number');
$dollarId = $uuid();
$dollarDraft = new EntryDraft('sales', $day, 'USD', 'Quincena sintética', [EntryLine::debit('receivable', '100.00', 'Total'),
    EntryLine::credit('income', '33.33', 'A'), EntryLine::credit('income', '33.33', 'B'), EntryLine::credit('income', '33.34', 'C')]);
$dollar = $post->post($dollarId, $dollarDraft);
check($dollar['rate'] === '58.98765432' && $dollar['rate_id'] === $rateId, 'The entry keeps its rate');
check($post->post($dollarId, $dollarDraft) == $dollar && DB::table('apollo_finance_entries')->count() === 1, 'A retry posts nothing');
fails(fn () => $post->post($dollarId, $sale('2031-01-15', 'USD', '100.00')), FinanceConflict::class);
$read = $entries->find($dollarId);
check($read['lines'][0]['debit'] === '5898.77' && array_sum(array_map(floatval(...), array_column($read['lines'], 'credit'))) === 5898.77
    && array_column($read['lines'], 'amount') === ['100.00', '-33.33', '-33.33', '-33.34'], 'Exact pesos: '.json_encode($read['lines']));
check($read['lines'][1]['account'] === ['role' => 'income', 'code' => '4999', 'name' => 'Ingresos por servicios'], 'Account of the entry');
check(! array_key_exists('move_id', $read), 'The ledger id stays inside');
fails(fn () => $rates->revise($uuid(), $rateId, 5, new ExchangeRate('60')), FinanceConflict::class);
$frozen(fn () => DB::table('apollo_finance_exchange_rates')->where('id', $rateId)->update(['rate' => '60']));

// Entries of two years alternate without repeating numbers. The yearly reset of AureusERP starts again from one.
$numbers = array_map(fn (string $date): string => $post->post($uuid(), $sale($date, 'DOP', '10.00'))['number'],
    ['2031-12-31', '2032-01-01', '2031-12-30', '2032-01-02', '2031-12-29']);
check(count(array_unique($numbers)) === 5 && array_map(fn (string $number): string => substr($number, 0, 9), $numbers) ===
    ['VEN/2031/', 'VEN/2032/', 'VEN/2031/', 'VEN/2032/', 'VEN/2031/'], 'Consecutive per year: '.json_encode($numbers));
check((int) substr($numbers[4], 9) === (int) substr($numbers[0], 9) + 2 && (int) substr($numbers[3], 9) === (int) substr($numbers[1], 9) + 1, 'Without gaps');

// The document, the entry and the number are saved or discarded together.
$state = $ledgerState();
fails(fn () => DB::transaction(function () use ($post, $sale, $uuid): void {
    $post->post($uuid(), $sale('2031-01-15', 'USD', '10.00'));
    throw new DomainException;
}), DomainException::class);
check($ledgerState() === $state, 'Joint rollback of Apollo, AureusERP and its sequence');

// What AureusERP accepts on its own: this is why the adapter and the triggers exist.
$accounting = $app->make(AccountManager::class);
$own = fn (string $credit): Move => BoundCompanyContext::during($company, function () use ($company, $user, $credit, $accounting): Move {
    $journal = DB::table('apollo_finance_journals')->where('operator_id', OPERATOR)->where('role', 'general')->value('journal_id');
    $move = Move::query()->create(['move_type' => 'entry', 'state' => 'draft', 'journal_id' => $journal, 'company_id' => $company,
        'currency_id'                          => DB::table('currencies')->where('name', 'DOP')->value('id'), 'creator_id' => $user, 'date' => '2031-01-15']);
    foreach (['receivable' => ['100.00', '0.00'], 'income' => ['0.00', $credit]] as $role => [$debit, $value]) {
        MoveLine::query()->create(['move_id' => $move->getKey(), 'name' => 'Directo', 'display_type' => 'product', 'currency_id' => $move->getAttribute('currency_id'),
            'account_id'                     => DB::table('apollo_finance_accounts')->where('operator_id', OPERATOR)->where('role', $role)->value('account_id'), 'creator_id' => $user,
            'debit'                          => $debit, 'credit' => $value, 'balance' => (float) $debit - (float) $value, 'amount_currency' => (float) $debit - (float) $value]);
    }

    return $accounting->confirmMove($accounting->computeAccountMove($move->refresh()));
});
$seal = static fn (Move $move, array $changes = []): bool => DB::table('apollo_finance_entries')->insert([...['operator_id' => OPERATOR, 'id' => (string) Str::uuid(),
    'move_id'                                                                                                               => $move->getKey(), 'number' => $move->getAttribute('name'), 'journal' => 'general', 'entry_date' => '2031-01-15', 'currency' => 'DOP'], ...$changes]);
$unbalanced = $own('60.00');
check(DB::table('accounts_account_moves')->where('id', $unbalanced->getKey())->value('state') === 'posted', 'AureusERP posts an unbalanced entry');
$frozen(fn () => $seal($unbalanced));
$balanced = $own('100.00');
$frozen(fn () => $seal($balanced, ['operator_id' => OTHER_OPERATOR]));
$frozen(fn () => $seal($balanced, ['entry_date' => '2031-01-14']));
$frozen(fn () => $seal($balanced, ['number' => 'OTRO']));
$frozen(fn () => $seal($balanced, ['journal' => 'sales']));
$frozen(fn () => $seal($balanced, ['currency' => 'USD', 'rate_id' => $rateId, 'rate' => '58.98765432']));
BoundCompanyContext::during($company, fn () => $accounting->resetToDraftMove($balanced->refresh()));
check(DB::table('accounts_account_moves')->where('id', $balanced->getKey())->value('state') === 'draft', 'AureusERP returns a posted entry to draft');
$frozen(fn () => $seal($balanced));

// A sealed entry resists every door of AureusERP and direct SQL.
$pesoId = $uuid();
$post->post($pesoId, $sale('2031-01-15', 'DOP', '250.00'));
$moveId = (int) DB::table('apollo_finance_entries')->where('id', $pesoId)->value('move_id');
$sealed = BoundCompanyContext::during($company, fn () => Move::query()->findOrFail($moveId));
$line = MoveLine::query()->withoutGlobalScopes()->where('move_id', $moveId)->orderBy('id')->firstOrFail();
$snapshot = $entries->find($pesoId);
$inside = fn (callable $work): Closure => fn () => BoundCompanyContext::during($company, $work);
$frozen($inside(fn () => $sealed->refresh()->update(['date' => '2031-02-01'])));
$frozen($inside(fn () => $line->refresh()->update(['debit' => 999])));
$frozen($inside(fn () => $accounting->resetToDraftMove($sealed->refresh())));
$frozen($inside(fn () => $accounting->cancelMove($sealed->refresh())));
$frozen($inside(fn () => $line->refresh()->delete()));
$frozen($inside(fn () => $sealed->refresh()->delete()));
$frozen(fn () => DB::table('accounts_account_move_lines')->insert([...(array) DB::table('accounts_account_move_lines')->where('id', $line->getKey())->first(), 'id' => 999_999]));
$frozen(fn () => DB::table('accounts_account_moves')->where('id', $moveId)->update(['state' => 'draft']));
$frozen(fn () => DB::statement('TRUNCATE accounts_account_moves CASCADE'));
foreach (['apollo_finance_entries', 'apollo_finance_operations', 'apollo_finance_books', 'apollo_finance_accounts', 'apollo_finance_journals', 'apollo_finance_provisionings'] as $table) {
    $frozen(fn () => DB::table($table)->update(['operator_id' => OPERATOR]));
    $frozen(fn () => DB::table($table)->delete());
}
$frozen(fn () => DB::table('apollo_finance_exchange_rates')->delete());
check($entries->find($pesoId) == $snapshot, 'The sealed entry is intact');

// The balance of the account still moves: AureusERP matches a collection against the sealed sale.
$collectionId = $uuid();
$post->post($collectionId, new EntryDraft('cash_dop', $day, 'DOP', 'Cobro sintético',
    [EntryLine::debit('cash_dop', '100.00', 'Efectivo'), EntryLine::credit('receivable', '100.00', 'Cobro')], 'branch-a'));
$collectionMove = (int) DB::table('apollo_finance_entries')->where('id', $collectionId)->value('move_id');
$receivable = (int) DB::table('apollo_finance_accounts')->where('operator_id', OPERATOR)->where('role', 'receivable')->value('account_id');
DB::transaction($inside(fn () => $accounting->reconcile(MoveLine::query()->whereIn('move_id', [$moveId, $collectionMove])->where('account_id', $receivable)->get())));
check((float) DB::table('accounts_account_move_lines')->where('move_id', $moveId)->where('account_id', $receivable)->value('amount_residual') === 150.0,
    'A partial collection lowers the open balance of a sealed entry');
check($entries->find($pesoId) == $snapshot, 'Matching changes nothing else');

// Operator, company and branch isolation.
fails(fn () => $as($member(OTHER_OPERATOR), fn () => $entries->find($pesoId)), FinanceNotFound::class);
check($as($member(OTHER_OPERATOR), fn () => $entries->list([], 1))['data'] === [], 'Another operator sees nothing');
$branch = $member(OPERATOR, 'branch-a');
fails(fn () => $as($branch, fn () => $post->post($uuid(), $sale('2031-01-15', 'DOP', '1.00', 'branch-b'))), AccessDenied::class);
fails(fn () => $as($branch, fn () => $post->post($uuid(), $sale('2031-01-15', 'DOP', '1.00'))), AccessDenied::class);
fails(fn () => $as($branch, fn () => $entries->find($pesoId)), FinanceNotFound::class);
$post->post($uuid(), $sale('2031-01-15', 'DOP', '5.00', 'branch-b', 'cash_dop', 'cash_dop'));
check(array_column($as($branch, fn () => $entries->list([], 1))['data'], 'id') === [$collectionId], 'A branch only sees its own');
check(count($entries->list(['journal' => 'cash_dop'], 1)['data']) === 2 && $entries->list(['from' => '2032-01-02'], 1)['data'][0]['number'] === $numbers[3], 'Filters');
fails(fn () => $as($member(OPERATOR, null, ['finance.view']), fn () => $post->post($uuid(), $sale('2031-01-15', 'DOP', '1.00'))), AccessDenied::class);
fails(fn () => $as($member(OPERATOR, null, ['reservations.view']), fn () => $entries->list([], 1)), AccessDenied::class);
$foreign = $as($member(OTHER_OPERATOR), fn () => $post->post($uuid(), $sale('2031-01-15', 'DOP', '7.00')));
check((int) DB::table('accounts_account_moves')->where('id', $foreign['move_id'])->value('company_id') === $otherCompany, 'Each operator posts in its company');
$mixed = $own('100.00');
DB::table('accounts_account_move_lines')->where('move_id', $mixed->getKey())->where('credit', '>', 0)
    ->update(['account_id' => DB::table('apollo_finance_accounts')->where('operator_id', OTHER_OPERATOR)->where('role', 'income')->value('account_id')]);
$frozen(fn () => $seal($mixed));

// Two processes at once.
$contend = function (string $mode, array $fields, callable $write, string $wait) use ($user, $uuid): array {
    $connection = 'apollo-finance-'.$mode.'-'.$uuid();
    $process = new Process([PHP_BINARY, __FILE__, $mode], input: json_encode([...$fields, 'user' => $user, 'connection' => $connection], JSON_THROW_ON_ERROR), timeout: 55);

    return json_decode(postgresContender($process, $connection, $write, $wait), true, flags: JSON_THROW_ON_ERROR);
};
$same = $uuid();
$count = DB::table('accounts_account_moves')->count();
$retried = $contend('post', ['id' => $same, 'date' => '2031-01-15', 'currency' => 'USD'], fn () => $post->post($same, $sale('2031-01-15', 'USD', '100.00')), 'advisory');
check($retried == $post->post($same, $sale('2031-01-15', 'USD', '100.00')) && DB::table('accounts_account_moves')->count() === $count + 1, 'Two equal requests post once');
$parallel = null;
$second = $contend('post', ['id' => $uuid(), 'date' => '2031-01-15', 'currency' => 'DOP'], function () use ($post, $sale, $uuid, &$parallel): void {
    $parallel = $post->post($uuid(), $sale('2031-01-15', 'DOP', '100.00'));
}, 'transactionid');
check((int) substr($second['number'], 9) === (int) substr($parallel['number'], 9) + 1, 'Two simultaneous entries take consecutive numbers');
$winner = $uuid();
$loser = $contend('propose', ['id' => $uuid(), 'date' => '2031-03-01'], fn () => $rates->propose($winner, BusinessDate::on('2031-03-01'), new ExchangeRate('60')), 'transactionid');
check($loser === ['conflict' => true] && $rates->list(['from' => '2031-03-01', 'to' => '2031-03-01'], 1)['data'][0]['rate'] === '60.00000000', 'One rate per day');
$rates->approve($uuid(), $winner, 1);
$late = $contend('revise', ['id' => $winner], fn () => $post->post($uuid(), $sale('2031-03-01', 'USD', '100.00')), 'transactionid');
check($late === ['conflict' => true] && $rates->find($winner)['rate'] === '60.00000000', 'The rate cannot change under an entry that is using it');

// A closed month refuses entries, also through the ledger, and only a second person opens it again.
$closing = $uuid();
$closed = $periods->close($closing, $january, 1);
check($closed['status'] === 'closed' && $periods->close($closing, $january, 1) == $closed, 'Closed once');
fails(fn () => $periods->close($uuid(), $january, 2), FinanceConflict::class);
$state = $ledgerState();
fails(fn () => $post->post($uuid(), $sale('2031-01-31', 'DOP', '1.00')), FinanceConflict::class);
check($ledgerState() === $state, 'A closed month leaves nothing behind');
$direct = $own('100.00');
$frozen(fn () => $seal($direct));
$frozen(fn () => DB::table('apollo_finance_periods')->where('id', $january)->update(['status' => 'open', 'revision' => 3]));
$frozen(fn () => DB::table('apollo_finance_periods')->where('id', $january)->update(['month' => '2031-08', 'revision' => 3]));
$frozen(fn () => DB::table('apollo_finance_periods')->delete());
$colleague = (int) User::withoutEvents(fn () => User::query()->forceCreate([
    'name' => 'Synthetic second person', 'email' => Str::uuid().'@example.invalid', 'password' => Hash::make(Str::random(32)), 'is_active' => true,
])->getKey());
$reopen = static fn (string $id, int $revision): array => $approvals->request((string) Str::uuid(), Periods::REOPENING, $id, $revision, 'Falta un asiento');
$decide = static fn (AuthorizedActor $actor, string $id, bool $approve): array => $as($actor, fn () => $approvals->decide((string) Str::uuid(), $id, 1, $approve));
$second = new AuthorizedActor($colleague, $uuid(), OPERATOR, null, ['finance.view', 'finance.refund']);
fails(fn () => $reopen($january, 1), FinanceConflict::class);
fails(fn () => $reopen($uuid(), 1), FinanceNotFound::class);
fails(fn () => $approvals->request($uuid(), 'unknown', $january, 2, 'Motivo'), InvalidArgumentException::class);
fails(fn () => $approvals->request($uuid(), Periods::REOPENING, $january, 2, '  '), InvalidArgumentException::class);
$request = $reopen($january, 2);
check($request['status'] === 'pending' && $request['subject'] === '2031-01' && $request['decided_by_user_id'] === null, 'Pending request');
fails(fn () => $reopen($january, 2), FinanceConflict::class);
// The same person with every capability, from the same membership or from another one.
$all = ['finance.view', 'finance.treasury', 'finance.refund', 'approvals.manager'];
fails(fn () => $decide($member(OPERATOR, null, $all), $request['id'], true), AccessDenied::class);
fails(fn () => $decide($member(OPERATOR, null, $all, $uuid()), $request['id'], true), AccessDenied::class);
fails(fn () => $decide($member(OPERATOR, null, $all, $uuid()), $request['id'], false), AccessDenied::class);
$frozen(fn () => DB::table('apollo_finance_approvals')->where('id', $request['id'])->update(['status' => 'approved', 'revision' => 2,
    'decided_by_user_id'                                                                              => $user, 'decided_by_membership_id' => $uuid(), 'decided_at' => gmdate('c')]));
fails(fn () => $decide(new AuthorizedActor($colleague, $uuid(), OPERATOR, null, ['finance.view', 'finance.treasury']), $request['id'], true), AccessDenied::class);
fails(fn () => $decide(new AuthorizedActor($colleague, $uuid(), OPERATOR, 'branch-a', $all), $request['id'], true), AccessDenied::class);
fails(fn () => $decide(new AuthorizedActor($colleague, $uuid(), OTHER_OPERATOR, null, $all), $request['id'], true), FinanceNotFound::class);
check($decide($second, $request['id'], false)['status'] === 'rejected' && $periods->list(['status' => 'closed'], 1)['data'][0]['id'] === $january, 'A rejection opens nothing');
fails(fn () => $decide($second, $request['id'], true), FinanceConflict::class);
$frozen(fn () => DB::table('apollo_finance_periods')->where('id', $january)->update(['status' => 'open', 'revision' => 3]));

// Two people approve at the same time: one decision and one reopening.
$request = $reopen($january, 2);
$decision = $uuid();
$other = $contend('decide', ['id' => $request['id'], 'decider' => $colleague],
    fn () => $as($second, fn () => $approvals->decide($decision, $request['id'], 1, true)), 'transactionid');
check($other === ['conflict' => true], 'The second decision loses');
check($as($second, fn () => $approvals->decide($decision, $request['id'], 1, true))['status'] === 'approved', 'The decision can be retried');
$events = $periods->history($january, 1)['data'];
check(array_column($events, 'action') === ['reopened', 'closed', 'opened'] && $events[0]['actor_name'] === 'Synthetic second person', 'The reopening belongs to who approved it');
$listed = $approvals->list(['status' => 'approved'], 1)['data'];
check(count($listed) === 1 && $listed[0]['requested_by_name'] === 'Synthetic finance actor' && $listed[0]['decided_by_name'] === 'Synthetic second person', 'Both people are recorded');
$post->post($uuid(), $sale('2031-01-31', 'DOP', '1.00'));

// Closing against posting: whoever arrives first wins and the other sees the result.
$waited = $contend('close', ['id' => $january, 'revision' => 3], fn () => $post->post($uuid(), $sale('2031-01-31', 'DOP', '2.00')), 'transactionid');
check($waited['status'] === 'closed', 'The closure waits for the entry in progress');
$march = $periods->list(['status' => 'open'], 1)['data'];
$march = $march[array_search('2031-03', array_column($march, 'month'), true)];
$count = DB::table('apollo_finance_entries')->count();
$tardy = $contend('post', ['id' => $uuid(), 'date' => '2031-03-31', 'currency' => 'DOP'], fn () => $periods->close($uuid(), $march['id'], $march['revision']), 'transactionid');
check($tardy === ['conflict' => true] && DB::table('apollo_finance_entries')->count() === $count, 'An entry cannot slip into a month being closed');
// An approval is spent with its revision: the month closed again needs a new one.
$frozen(fn () => DB::table('apollo_finance_periods')->where('id', $january)->update(['status' => 'open', 'revision' => 5]));
$decide($second, $reopen($january, 4)['id'], true);

require __DIR__.'/invoices.php';
require __DIR__.'/credit-notes.php';
require __DIR__.'/documents.php';
require __DIR__.'/receipts.php';
require __DIR__.'/applications.php';
require __DIR__.'/treasury.php';
require __DIR__.'/bank-reconciliations.php';
require __DIR__.'/supplier-invoices.php';
require __DIR__.'/supplier-payments.php';
require __DIR__.'/supplier-advances.php';
require __DIR__.'/supplier-volume.php';
require __DIR__.'/receipt-documents.php';
require __DIR__.'/trial-balance.php';
require __DIR__.'/financial-statements.php';
require __DIR__.'/cash-flow.php';
require __DIR__.'/expenses.php';
require __DIR__.'/payment-terms.php';

// The runtime role of a dedicated installation can post and read, and cannot rewrite.
DB::statement('CREATE ROLE apollo_finance_runtime');
DB::statement('GRANT SELECT ON TABLE public.users, public.companies, public.currencies, public.user_allowed_companies TO apollo_finance_runtime');
DB::statement('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.partners_partners, public.chatter_followers TO apollo_finance_runtime');
DB::statement('GRANT USAGE, SELECT ON SEQUENCE public.chatter_followers_id_seq TO apollo_finance_runtime');
DB::statement('GRANT SELECT ON TABLE public.apollo_reservation_routes, public.apollo_reservation_excursions, public.apollo_catalog_places, public.apollo_parties_profiles,
    public.apollo_operations_services, public.apollo_operations_missions, public.apollo_operations_mission_services, public.apollo_operations_regularizations, public.apollo_reservation_voucher_settings TO apollo_finance_runtime');
DB::statement('GRANT SELECT, UPDATE (status, revision) ON TABLE public.apollo_reservations TO apollo_finance_runtime');
foreach (require $root.'/modules/Apollo/Finance/database/runtime-grants.php' as $grant) {
    DB::statement('GRANT '.$grant.' TO apollo_finance_runtime');
}
$runtimeSale = $reserve(['agency_id' => $lagoon], ['date' => '2031-01-08', 'currency' => 'USD', 'amount' => '12.00']);
$runtimeBill = $bill(['10.00']);
DB::statement('GRANT SELECT ON TABLE public.apollo_operations_service_costs, public.apollo_operations_unplanned_services, public.apollo_operations_mission_stops TO apollo_finance_runtime');
$runtimeRide = $serve();
$runtimeOdd = $serve(['amount' => '40.00']);
DB::statement('SET ROLE apollo_finance_runtime');
$decide($second, $annul($charge([$runtimeRide])['id'])['id'], true);
$runtimeBilled = $charge([$runtimeRide]);
$decide($second, $charge([$runtimeOdd], ['amounts' => ['41.00'], 'reason' => 'Motivo'])['approval_id'], true);
check($runtimeBilled['status'] === 'registered' && $payables->pending($november, [], 1)['data'] !== [] && is_array($payables->exceptions($november, null, 1)['data']), 'The runtime role registers, approves and voids supplier invoices');
$runtimePayment = $payCarrier([$runtimeBilled['id'] => '9.99']);
$confirmPayment($runtimePayment);
$runtimeLine = $applyAdvance($runtimePayment, $runtimeBilled, '0.01');
$decide($reviewer, $withdraw($runtimeLine)['id'], true);
$decide($reviewer, $reversePayment($runtimePayment)['id'], true);
$payablesQuery = $app->make(Payables::class);
check($payments->find($runtimePayment['id'])['status'] === 'reversed'
    && $payablesQuery->invoices([], 1)['data'] !== []
    && $payablesQuery->aging([], 1)['data'] !== []
    && $payablesQuery->statement(['supplier_id' => $carrier, 'currency' => 'DOP'], 1)['data'] !== [],
    'The runtime role applies, reverses and reads supplier balances, aging and statement');
$runtimeInvoice = $issue($byHand([$runtimeSale['service']]));
check($runtimeInvoice['total_amount'] === '12.00' && $invoices->exceptions(1)['data'] !== [], 'The runtime role invoices');
$approve($ask($runtimeInvoice['id']));
check($credited($runtimeInvoice['id']) === '12.00' && $issue($byHand([$runtimeSale['service']]))['total_amount'] === '12.00', 'The runtime role credits and invoices again');
check(str_starts_with($documents->download($uuid(), $sold['id'])['pdf'], '%PDF-'), 'The runtime role saves and reads a PDF');
check(str_starts_with($noteDocuments->download($uuid(), $notes->list(['invoice_id' => $runtimeInvoice['id']], 1)['data'][0]['id'])['pdf'], '%PDF-')
    && str_contains(implode(pdfPages($documents->download($uuid(), $runtimeInvoice['id'])['pdf'])), 'ANULADA'), 'And the ones of a credit note and its invoice');
$runtimeReceipt = $receive();
$decide($second, $takeBack($runtimeReceipt['id'])['id'], true);
check($receipts->find($runtimeReceipt['id'])['status'] === 'reversed', 'The runtime role receives and reverses');
$receiptDocuments = $app->make(ReceiptDocuments::class);
check(str_starts_with($receiptDocuments->download($uuid(), $runtimeReceipt['id'])['pdf'], '%PDF-')
    && str_contains(implode(pdfPages($receiptDocuments->download($uuid(), $runtimeReceipt['id'])['pdf'])), 'REVERSADO'), 'The runtime role saves and reads a receipt PDF');
$runtimePaid = $pay('10.00');
$runtimeApplied = $apply($runtimePaid['id'], $runtimeBill['id'], '10.00');
$decide($second, $undo($runtimeApplied)['id'], true);
$apply($runtimePaid['id'], $runtimeBill['id'], '4.00');
$approve($ask($runtimeBill['id']));
check($left($runtimePaid['id']) === '10.00' && $receivables->statement(['agency_id' => $duna, 'currency' => 'USD'], 1)['data'] !== [] && $receivables->aging([], 1)['data'] !== [], 'The runtime role applies, releases and reads balances');
$runtimeDeposit = $deposit(['branchId' => 'branch-a', 'date' => '2031-12-05', 'amount' => '1.00']);
$decide($second, $deposits->requestReversal($uuid(), $runtimeDeposit['id'], 1, 'Motivo')['id'], true);
$runtimeExpense = $app->make(Expenses::class)->register($uuid(), new ExpenseDraft('branch-a', 'transfer', 'DOP', '1.00', BusinessDate::on('2031-12-05'), 'tolls', null, 'Chofer', null, 'Peaje Runtime', 'PR-1', null));
$decide($second, $app->make(Expenses::class)->requestVoid($uuid(), $runtimeExpense['id'], 1, 'Motivo')['id'], true);
check($app->make(Expenses::class)->find($runtimeExpense['id'])['status'] === 'voided', 'The runtime role registers and voids expenses');
$runtimeClosing = $count('2031-12-05', '0.00', 'branch-a');
$decide($second, $explain($runtimeClosing['id'])['id'], true);
check($treasury->movements(new TreasuryBox('branch-a', 'cash', 'DOP'), [], 1)['data'] !== [], 'The runtime role reads what moved a box');
$decide($second, $closings->requestReopening($uuid(), $runtimeClosing['id'], 1, 'Motivo')['id'], true);
check($closings->find($runtimeClosing['id'])['status'] === 'reopened' && $treasury->boxes() !== [] && $treasury->movements(new TreasuryBox('branch-a', 'cash', 'DOP'), [], 1)['data'] === [], 'The runtime role deposits, counts, adjusts, reopens and reads balances');
$runtimeSheet = $openSheet('2031-12-05', '0.00', ['branchId' => 'branch-a']);
$runtimeSheet = $sheets->revise($uuid(), $runtimeSheet['id'], 1, [], array_column($sheets->movements($runtimeSheet['id'], 'in_transit', 1)['data'], 'entry_id'), []);
$runtimeSheet = $sheets->revise($uuid(), $runtimeSheet['id'], 2, ['statement_balance' => $runtimeSheet['marked_amount']], [], []);
$runtimeSheet = $sheets->close($uuid(), $runtimeSheet['id'], 3);
$decide($second, $sheets->requestReopening($uuid(), $runtimeSheet['id'], 4, 'Motivo')['id'], true);
check($sheets->discard($uuid(), $runtimeSheet['id'], 5)['status'] === 'discarded', 'The runtime role reconciles, reopens and discards');
$runtime = $post->post($uuid(), $sale('2031-01-15', 'USD', '12.00'));
check($entries->find($runtime['id'])['lines'][0]['debit'] === '707.85', 'The runtime role posts');
check($entries->trialBalance('2031-01-01', '2031-12-31')['balanced'] === true, 'The runtime role reads trial balance');
check($app->make(PaymentTerms::class)->show()['revision'] >= 0, 'The runtime role reads payment terms');
check($entries->incomeStatement('2031-01-01', '2031-12-31')['currency'] === 'DOP', 'The runtime role reads income statement');
check($entries->balanceSheet('2031-12-31')['currency'] === 'DOP', 'The runtime role reads balance sheet');
check($entries->cashFlow('2031-01-01', '2031-12-31')['currency'] === 'DOP', 'The runtime role reads cash flow');
$runtimeCsv = '';
($entries->export($uuid(), ['from' => '2031-01-01', 'to' => '2031-12-31'])['stream'])(static function (string $chunk) use (&$runtimeCsv): void {
    $runtimeCsv .= $chunk;
});
check(str_starts_with($runtimeCsv, "\xEF\xBB\xBF") && str_contains($runtimeCsv, $runtime['number']), 'The runtime role exports entries CSV');
$rates->propose($uuid(), BusinessDate::on('2031-04-01'), new ExchangeRate('60'));
$periods->close($uuid(), $january, 5);
$decide($second, $reopen($january, 6)['id'], true);
foreach (['apollo_finance_entries', 'apollo_finance_operations', 'apollo_finance_periods', 'apollo_finance_approvals', 'apollo_finance_payment_terms', 'apollo_finance_invoices', 'apollo_finance_invoice_lines', 'apollo_finance_supplier_invoices', 'apollo_finance_supplier_invoice_lines', 'apollo_finance_supplier_invoice_postings', 'apollo_finance_supplier_invoice_voids', 'apollo_finance_supplier_payments', 'apollo_finance_supplier_allocations', 'apollo_finance_supplier_payment_postings', 'apollo_finance_supplier_payment_reversals', 'apollo_finance_supplier_applications', 'apollo_finance_supplier_release_requests', 'apollo_finance_supplier_releases', 'apollo_finance_invoice_documents', 'apollo_finance_credit_note_documents', 'apollo_finance_receipt_documents', 'apollo_finance_credit_requests', 'apollo_finance_credit_notes', 'apollo_finance_credit_note_lines', 'apollo_finance_receipts', 'apollo_finance_receipt_reversals', 'apollo_finance_receipt_applications', 'apollo_finance_receipt_releases', 'apollo_finance_deposits', 'apollo_finance_deposit_reversals', 'apollo_finance_expenses', 'apollo_finance_expense_voids', 'apollo_finance_cash_closings', 'apollo_finance_cash_reopenings', 'apollo_finance_cash_adjustments', 'apollo_finance_bank_reconciliations', 'accounts_account_moves', 'accounts_account_move_lines'] as $table) {
    fails(fn () => DB::transaction(fn () => DB::table($table)->delete()), QueryException::class);
}
DB::statement('RESET ROLE');

foreach ($migrations as $file) {
    if (str_contains(basename($file), '_index_apollo_finance_supplier_allocations')) {
        (require $file)->down();
        (require $file)->up();

        continue;
    }
    $refuses($file);
}

require __DIR__.'/ledger-restore.php';

echo "Apollo finance ledger, rates, immutability, concurrency and isolation verified\n";
