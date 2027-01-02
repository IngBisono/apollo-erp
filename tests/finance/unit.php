<?php

declare(strict_types=1);

use Apollo\Finance\Application\FinanceOperation;
use Apollo\Finance\Application\LedgerCatalog;
use Apollo\Finance\Application\LedgerPosting;
use Apollo\Finance\Domain\AccountingMonth;
use Apollo\Finance\Domain\BankStatement;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\CashCount;
use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\DepositDraft;
use Apollo\Finance\Domain\EntriesExport;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Finance\Domain\ExchangeRate;
use Apollo\Finance\Domain\ExpenseDraft;
use Apollo\Finance\Domain\Fortnight;
use Apollo\Finance\Domain\InvoiceDocument;
use Apollo\Finance\Domain\InvoiceDraft;
use Apollo\Finance\Domain\InvoiceRequest;
use Apollo\Finance\Domain\PaymentTermsDraft;
use Apollo\Finance\Domain\ReceiptDocument;
use Apollo\Finance\Domain\ReceiptDraft;
use Apollo\Finance\Domain\ServicePeriod;
use Apollo\Finance\Domain\SupplierInvoiceDraft;
use Apollo\Finance\Domain\SupplierInvoiceRequest;
use Apollo\Finance\Domain\SupplierPaymentDraft;
use Apollo\Finance\Infrastructure\DompdfInvoiceRenderer;
use Apollo\Platform\Documents\PdfPrinter;

require dirname(__DIR__).'/identity/support.php';
require dirname(__DIR__).'/core/pdf-pages.php';
$loader->addPsr4('Apollo\\Finance\\', $root.'/modules/Apollo/Finance/src');
$loader->addPsr4('Apollo\\Platform\\', $root.'/modules/Apollo/Platform/src');
$invalid = InvalidArgumentException::class;

// Amounts are exact strings: no exponent, sign, thousands separator or missing decimal.
check(Cents::parse('9999999999.99') === 999_999_999_999 && Cents::format(-105) === '-1.05' && Cents::format(7) === '0.07', 'Exact cents');
foreach (['1', '1.5', '1.005', '01.00', '-1.00', '1e2', "1.00\n", '10000000000.00', '1,000.00'] as $amount) {
    fails(fn () => Cents::parse($amount), $invalid);
}

// Money received: one customer, cash in a cash box and the rest in a bank with its reference, and never a card number.
$receipt = static fn (array $change = []): ReceiptDraft => new ReceiptDraft(...[...['agencyId' => '11111111-1111-4111-8111-111111111111', 'reservationId' => null, 'branchId' => 'branch-a',
    'method'                                                                                   => 'transfer', 'currency' => 'USD', 'amount' => '10.00', 'date' => BusinessDate::on('2026-12-05'), 'reference' => ' TRX-1 '], ...$change]);
check($receipt()->reference === 'TRX-1' && $receipt(['method' => 'cash', 'reference' => null])->reference === null, 'The reference is optional in cash');
check([ReceiptDraft::box('cash', 'DOP'), ReceiptDraft::box('transfer', 'USD'), ReceiptDraft::box('terminal', 'DOP')] === ['cash_dop', 'bank_usd', 'bank_dop'], 'Where each method enters');
check(ReceiptDraft::boxes() === ['cash_dop', 'cash_usd', 'bank_dop', 'bank_usd'], 'What a branch needs to receive money');
foreach ([['reference' => null], ['method' => 'terminal', 'reference' => null], ['reference' => ' '], ['agencyId' => null], ['reservationId' => '22222222-2222-4222-8222-222222222222'], ['amount' => '0.00'], ['amount' => '-1.00'],
    ['currency' => 'EUR'], ['method'       => 'cheque'], ['branchId' => 'Sucursal 1'], ['reference' => '4242424242424242'], ['reference' => 'Visa 4242 4242 4242 4242'], ['reference' => '3782-822463-10005']] as $change) {
    fails(fn () => $receipt($change), $invalid);
}
foreach (['4242424242424241', '20261205000123456', 'Lote 12 · 4242', '001-1234567-8'] as $reference) {
    check($receipt(['reference' => $reference])->reference === $reference, 'Not a card: '.$reference);
}
check(BusinessDate::on('2026-12-05')->orLater('2026-12-06')->value === '2026-12-06' && BusinessDate::on('2026-12-05')->orLater('2026-12-04')->value === '2026-12-05', 'The later day');

// Cash taken to the bank of its branch, and what somebody counts in a box.
$taken = static fn (array $change = []): DepositDraft => new DepositDraft(...[...['branchId' => 'branch-a', 'currency' => 'USD', 'amount' => '10.00', 'date' => BusinessDate::on('2026-12-05'), 'reference' => ' Volante  7 '], ...$change]);
check([$taken()->box->role, $taken()->bank->role, $taken()->reference] === ['cash_usd', 'bank_usd', 'Volante 7'], 'From the cash box to the bank of the same currency');
foreach ([['amount' => '0.00'], ['amount' => '-1.00'], ['currency' => 'EUR'], ['branchId' => 'Sucursal 1'], ['reference' => ' '], ['reference' => str_repeat('1', 121)]] as $change) {
    fails(fn () => $taken($change), $invalid);
}
$counted = static fn (string $amount): CashCount => new CashCount('branch-a', 'DOP', BusinessDate::on('2026-12-05'), $amount);
check([$counted('90.00')->difference('100.50'), $counted('100.50')->difference('100.50'), $counted('0.00')->difference('-0.50')] === [-1050, 0, 50], 'Missing, exact and left over');
fails(fn () => $counted('-1.00'), $invalid);
fails(fn () => Cents::signed('1.5'), $invalid);
check(Cents::signed('-12345678901.05') === -1_234_567_890_105, 'A balance may be larger than an amount');

// What a person notes of a bank statement: exact amounts with a sign, and never without a reason.
$note = static fn (mixed ...$fields): array => BankStatement::items([(object) $fields]);
check($note(amount: '-12.50', reason: ' Comisión  de marzo ') === [['amount' => '-12.50', 'reason' => 'Comisión de marzo']] && BankStatement::items([]) === [], 'A fee');
foreach ([['amount' => '0.00', 'reason' => 'A'], ['amount'              => '-0.00', 'reason' => 'A'], ['amount' => '1', 'reason' => 'A'], ['amount' => 1, 'reason' => 'A'], ['amount' => '1.00'], ['amount' => '1.00', 'reason' => ' '],
    ['amount' => '1.00', 'reason' => 'A', 'entry_id' => 'A'], ['amount' => '10000000000.00', 'reason' => 'A']] as $fields) {
    fails(fn () => $note(...$fields), $invalid);
}
fails(fn () => BankStatement::items(array_fill(0, 51, (object) ['amount' => '1.00', 'reason' => 'A'])), $invalid);
fails(fn () => BankStatement::items(['amount' => '1.00', 'reason' => 'A']), $invalid);
fails(fn () => new BankStatement(BusinessDate::on('2026-12-05'), '1000000000000.00'), $invalid);

// The accounting day is the one of Santo Domingo, also at the end of the year.
check(BusinessDate::at(new DateTimeImmutable('2027-01-01T03:59:59Z'))->value === '2026-12-31', 'Still the previous year');
check(BusinessDate::at(new DateTimeImmutable('2027-01-01T04:00:00Z'))->value === '2027-01-01', 'Already the next year');
foreach (['2026-02-29', '2026-13-01', '1999-01-01', '2026-1-1', "2026-01-01\n"] as $date) {
    fails(fn () => BusinessDate::on($date), $invalid);
}

check(AccountingMonth::of(BusinessDate::at(new DateTimeImmutable('2027-01-01T03:59:59Z')))->value === '2026-12', 'The month closes at midnight in Santo Domingo');
foreach (['2026-13', '2026-00', '2026-1', '1999-01', "2026-01\n"] as $month) {
    fails(fn () => new AccountingMonth($month), $invalid);
}

// Rates keep eight decimals and convert without floating point.
check((new ExchangeRate('60'))->value === '60.00000000' && (new ExchangeRate('58.98765432'))->value === '58.98765432', 'Canonical rate');
foreach (['0', '0.00000000', '-1', '60.', '.5', '060', '60.123456789', '6e1', '10000000000'] as $rate) {
    fails(fn () => new ExchangeRate($rate), $invalid);
}
// AureusERP keeps the inverse with four decimals: 100.00 at 60 became 5988.02 instead of 6000.00.
check((new ExchangeRate('60'))->pesos(10_000) === 600_000, 'Exact conversion');
check((new ExchangeRate('58.98765432'))->pesos(12_345) === 728_203, 'Rounded to the cent');
check((new ExchangeRate('0.5'))->pesos(1) === 1 && (new ExchangeRate('0.49999999'))->pesos(1) === 0, 'Half goes up');
check((new ExchangeRate('99.99999999'))->pesos(99_999_999_999) === 9_999_999_998_900, 'Largest amounts stay exact');
fails(fn () => (new ExchangeRate('9999999999'))->pesos(999_999_999_999), $invalid);
fails(fn () => (new ExchangeRate('101'))->pesos(999_999_999_999), $invalid);

// Three thirds: each line loses its fraction and the missing cent goes back to one of them.
$rate = new ExchangeRate('60.33333333');
$thirds = $rate->allocate([3_333, 3_333, 3_334]);
check(array_sum($thirds) === $rate->pesos(10_000), 'Lines add up to the converted total');
mt_srand(20261224);
for ($case = 0; $case < 2000; $case++) {
    $rate = new ExchangeRate(mt_rand(1, 99).'.'.str_pad((string) mt_rand(0, 99_999_999), 8, '0', STR_PAD_LEFT));
    $cents = array_map(static fn (): int => mt_rand(1, 5_000_000), range(1, mt_rand(1, 12)));
    $pesos = $rate->allocate($cents);
    check(array_sum($pesos) === $rate->pesos(array_sum($cents)), 'Allocation adds up');
    foreach ($pesos as $index => $amount) {
        check(abs($amount - $rate->pesos($cents[$index])) <= 1, 'No line moves more than one cent');
    }
}

// An unbalanced entry cannot even be described.
$date = BusinessDate::on('2031-01-15');
$draft = static fn (string $currency, EntryLine ...$lines): EntryDraft => new EntryDraft('sales', $date, $currency, ' Servicios  de enero ', $lines);
$usd = $draft('USD', EntryLine::debit('receivable', '100.00', 'Total'), EntryLine::credit('income', '33.33', 'A'),
    EntryLine::credit('income', '33.33', 'B'), EntryLine::credit('income', '33.34', 'C'));
check($usd->description === 'Servicios de enero' && $usd->accounts() === ['receivable', 'income'], 'Normalized entry');
$pesos = $usd->pesos(new ExchangeRate('60.33333333'));
check($pesos[0] === 603_333 && array_sum(array_slice($pesos, 1)) === 603_333, 'Both sides are equal in pesos');
fails(fn () => $usd->pesos(null), $invalid);
fails(fn () => $draft('DOP', EntryLine::debit('receivable', '100.00', 'A'), EntryLine::credit('income', '60.00', 'B')), $invalid);
fails(fn () => $draft('DOP'), $invalid);
fails(fn () => $draft('EUR', EntryLine::debit('receivable', '1.00', 'A'), EntryLine::credit('income', '1.00', 'B')), $invalid);
fails(fn () => $draft('DOP', EntryLine::debit('receivable', '1.00', 'A'), EntryLine::credit('income', '1.00', 'B'))->pesos(new ExchangeRate('60')), $invalid);
fails(fn () => EntryLine::debit('receivable', '0.00', 'A'), $invalid);
fails(fn () => EntryLine::debit('accounts/1', '1.00', 'A'), $invalid);
fails(fn () => EntryLine::debit('receivable', '1.00', "A\u{0085}"), $invalid);
fails(fn () => $draft('USD', EntryLine::debit('receivable', '0.01', 'A'), EntryLine::credit('income', '0.01', 'B'))->pesos(new ExchangeRate('0.1')), $invalid);
fails(fn () => new LedgerPosting(1, 1, 1, '2031-01-15', 'DOP', 'A', [['account_id' => 1, 'label' => 'A', 'debit' => 100, 'credit' => 60, 'amount' => 0]]), $invalid);

// The intent decides whether a retry is the same operation.
$id = '00000000-0000-4000-8000-000000000071';
$operation = static fn (array $intent): FinanceOperation => FinanceOperation::create($id, 'entry', 'posted', $intent);
check($operation($usd->fields())->fingerprint() === $operation($usd->fields())->fingerprint(), 'Stable fingerprint');
check($operation(['a' => 1])->fingerprint() !== $operation(['a' => 2])->fingerprint(), 'Intent is part of the fingerprint');
fails(fn () => new FinanceOperation($id, 'entry', 'posted', '00000000-0000-4000-8000-000000000072', 0), $invalid);

$derived = FinanceOperation::derived($id, 'period', 'reopened', '00000000-0000-4000-8000-000000000072', 2, []);
check($derived->operationId !== $id && $derived == FinanceOperation::derived($id, 'period', 'reopened', '00000000-0000-4000-8000-000000000072', 2, []), 'The second effect has its own stable id');

// The provisional catalog creates cash and banks per branch and the six expense categories.
$chart = require $root.'/modules/Apollo/Finance/config/finance.php';
$catalog = new LedgerCatalog($chart, ['punta-cana', 'santo-domingo']);
check(count($catalog->accounts) === 14 + 4 * 2 && count($catalog->journals) === 5 + 4 * 2, 'One cash box per currency and branch');
check(in_array('1101-PUNTA-CANA', array_column($catalog->accounts, 'code'), true), 'The branch is part of the code');
foreach (['6101', '6102', '6103', '6104', '6105', '6106'] as $expenseCode) {
    check(in_array($expenseCode, array_column($catalog->accounts, 'code'), true), 'Expense category account '.$expenseCode);
}
$chart['accounts']['cost']['code'] = $chart['accounts']['income']['code'];
fails(fn () => new LedgerCatalog($chart, []), $invalid);

// Branch expenses: fixed categories, description required for other, receipt vs reason exclusivity.
$expense = static fn (array $change = []): ExpenseDraft => new ExpenseDraft(...[
    ...[
        'branchId'        => 'branch-a',
        'method'          => 'cash',
        'currency'        => 'DOP',
        'amount'          => '150.00',
        'date'            => $date,
        'category'        => 'fuel',
        'description'     => null,
        'recipient'       => '  Juan  Pérez ',
        'reservationId'   => null,
        'merchant'        => ' Estación  Sur ',
        'receiptNumber'   => ' fac-01 ',
        'noReceiptReason' => null,
    ],
    ...$change,
]);
$validExpense = $expense();
check($validExpense->recipient === 'Juan Pérez'
    && $validExpense->merchant === 'Estación Sur'
    && $validExpense->receiptNumber === 'fac-01'
    && $validExpense->accountRole() === 'expense_fuel'
    && $validExpense->box->role === 'cash_dop', 'Valid expense with receipt');
$withoutReceipt = $expense(['category' => 'other', 'description' => ' Compra urgente ', 'merchant' => null, 'receiptNumber' => null, 'noReceiptReason' => ' Peaje rural sin máquina ']);
check($withoutReceipt->description === 'Compra urgente' && $withoutReceipt->noReceiptReason === 'Peaje rural sin máquina' && $withoutReceipt->accountRole() === 'expense_other', 'Expense without receipt');
foreach ([
    ['method' => 'terminal'],
    ['currency' => 'EUR'],
    ['amount' => '0.00'],
    ['category' => 'unknown'],
    ['category' => 'other', 'description' => null],
    ['category' => 'other', 'description' => '   '],
    ['recipient' => '   '],
    ['reservationId' => 'not-a-uuid'],
    ['merchant' => null, 'receiptNumber' => 'F-1', 'noReceiptReason' => null],
    ['merchant' => 'Comercio', 'receiptNumber' => null, 'noReceiptReason' => null],
    ['merchant' => null, 'receiptNumber' => null, 'noReceiptReason' => null],
    ['merchant' => 'Comercio', 'receiptNumber' => 'F-1', 'noReceiptReason' => 'Motivo'],
    ['merchant' => "\u{200B}", 'receiptNumber' => 'F-1', 'noReceiptReason' => null],
    ['merchant' => 'Comercio', 'receiptNumber' => "\u{200B}", 'noReceiptReason' => null],
    ['merchant' => null, 'receiptNumber' => null, 'noReceiptReason' => "\u{200B}"],
] as $badExpense) {
    fails(fn () => $expense($badExpense), $invalid);
}

// Fortnights: the 15th and the 16th, the end of each month and midnight in Santo Domingo.
foreach (['2026-01-01' => ['2026-01-01', '2026-01-15'], '2026-01-15' => ['2026-01-01', '2026-01-15'], '2026-01-16' => ['2026-01-16', '2026-01-31'], '2026-01-31' => ['2026-01-16', '2026-01-31'],
    '2026-04-30'       => ['2026-04-16', '2026-04-30'], '2026-02-28' => ['2026-02-16', '2026-02-28'], '2028-02-29' => ['2028-02-16', '2028-02-29'], '2100-02-20' => ['2100-02-16', '2100-02-28']] as $day => $bounds) {
    $fortnight = Fortnight::of(BusinessDate::on($day));
    check([$fortnight->from, $fortnight->to] === $bounds, 'Fortnight of '.$day);
}
check(Fortnight::of(BusinessDate::at(new DateTimeImmutable('2026-01-16T03:59:59Z')))->from === '2026-01-01', 'Still the 15th in Santo Domingo');
check(Fortnight::of(BusinessDate::at(new DateTimeImmutable('2026-01-16T04:00:00Z')))->from === '2026-01-16', 'Already the 16th');
check(Fortnight::of(BusinessDate::at(new DateTimeImmutable('2026-03-01T03:59:59Z')))->to === '2026-02-28', 'Still February');
foreach (['2026-01-15', '2026-01-02', '2026-13-01', '1999-01-01', "2026-01-16\n", ''] as $start) {
    fails(fn () => new Fortnight($start), $invalid);
}

// Invoice drafts: what enters, what stays out and what the fingerprint notices.
$agencyId = '00000000-0000-4000-8000-0000000000a1';
$serviceIds = array_map(static fn (int $n): string => sprintf('00000000-0000-4000-8000-%012d', $n), range(1, 9));
$service = static fn (int $n, array $changes = []): array => [...[
    'service_id'  => $serviceIds[$n], 'type' => 'transfer', 'reservation_id' => $serviceIds[$n], 'reservation_revision' => 1, 'reservation_code' => 'R-00000'.$n, 'branch_id' => 'branch-a',
    'agency_id'   => $agencyId, 'agency_name' => 'Agencia', 'agency_reference' => null, 'holder_name' => 'Titular', 'service_date' => '2026-01-10', 'description' => 'Traslado',
    'charge_unit' => 'service', 'quantity' => 1, 'currency' => 'USD', 'amount' => '10.10', 'status' => 'active', 'removed' => false, 'no_show' => false,
], ...$changes];
$ofFortnight = static fn (array $noShows = []): InvoiceRequest => InvoiceRequest::ofFortnight($date, $agencyId, 'USD', new Fortnight('2026-01-01'), null, $noShows);
$byHand = InvoiceRequest::ofServices($date, [$serviceIds[1], $serviceIds[0]]);
check($byHand->serviceIds === [$serviceIds[0], $serviceIds[1]], 'The order of a selection does not matter');
fails(fn () => InvoiceRequest::ofServices($date, []), $invalid);
fails(fn () => InvoiceRequest::ofServices($date, [$serviceIds[0], $serviceIds[0]]), $invalid);
fails(fn () => InvoiceRequest::ofServices($date, ['1']), $invalid);
fails(fn () => InvoiceRequest::ofFortnight($date, $agencyId, 'EUR', new Fortnight('2026-01-01'), null, []), $invalid);
foreach (['price_pending' => ['amount' => null, 'currency' => null], 'currency_unsupported' => ['currency' => 'EUR'], 'no_charge' => ['amount' => '0.00'], 'amount_out_of_range' => ['amount' => '10000000000.00'],
    'suspended'           => ['status' => 'suspended'], 'cancelled' => ['status' => 'cancelled', 'amount' => null], 'removed' => ['removed' => true]] as $reason => $changes) {
    check(InvoiceDraft::obstacle($service(0, $changes)) === $reason, 'Reason '.$reason);
}
$mixed = [$service(0), $service(1), $service(2, ['no_show' => true]), $service(3, ['currency' => 'DOP']), $service(4)];
$drafted = new InvoiceDraft($ofFortnight(), $mixed, [$serviceIds[4]]);
check($drafted->base === 2020 && $drafted->tax === 0 && $drafted->branchId === 'branch-a' && array_column($drafted->excluded, 'reason') === ['no_show', 'other_currency'], 'Fortnight without the no-show nor what was invoiced');
check(count((new InvoiceDraft($ofFortnight([$serviceIds[2]]), $mixed, []))->lines) === 4, 'A person includes the no-show');
check(count((new InvoiceDraft($byHand, [$service(0), $service(1, ['no_show' => true])], []))->lines) === 2, 'Choosing a no-show by hand is including it');
check((new InvoiceDraft($byHand, [$service(0), $service(1, ['branch_id' => 'branch-b'])], []))->branchId === null, 'Several branches');
fails(fn () => new InvoiceDraft($byHand, [$service(0), $service(1, ['currency' => 'DOP'])], []), $invalid);
fails(fn () => new InvoiceDraft($byHand, [$service(0), $service(1, ['agency_id' => null])], []), $invalid);
fails(fn () => new InvoiceDraft($byHand, [$service(0, ['agency_id' => null]), $service(1, ['agency_id' => null])], []), $invalid);
fails(fn () => new InvoiceDraft($byHand, [$service(0, ['amount' => '9999999999.99']), $service(1)], []), $invalid);
$due = BusinessDate::on('2026-01-30');
$print = static fn (array $changes = [], ?string $rate = '60.00000000', ?BusinessDate $dueDate = null, bool $termMissing = false): string => (new InvoiceDraft($byHand, [$service(0, $changes)], []))->fingerprint($date, $dueDate ?? $due, $rate, $termMissing);
check($print() === $print(['reservation_revision' => 7]), 'A revision that changes nothing visible keeps the fingerprint');
foreach ([['amount' => '10.11'], ['holder_name' => 'Otro'], ['service_date' => '2026-01-11'], ['agency_name' => 'Otra'], ['quantity' => 2], ['description' => 'Otro']] as $changes) {
    check($print() !== $print($changes), 'The fingerprint notices '.key($changes));
}
check($print() !== $print([], '61.00000000'), 'The fingerprint notices the rate');
check($print() !== $print([], '60.00000000', BusinessDate::on('2026-01-31')), 'The fingerprint notices the due date');
check($print() !== $print([], '60.00000000', $due, true), 'The fingerprint notices whether a general term exists');

// Payment terms: 0..180 days, month/year crossings, leap day, direct sale and fallback.
check(BusinessDate::on('2031-01-31')->addDays(15)->value === '2031-02-15', 'January 31 plus 15 days');
check(BusinessDate::on('2031-01-31')->addDays(30)->value === '2031-03-02', 'January 31 plus 30 days in non-leap year');
check(BusinessDate::on('2032-02-28')->addDays(1)->value === '2032-02-29', 'Leap year crossing');
check(BusinessDate::on('2031-12-31')->addDays(15)->value === '2032-01-15', 'Year crossing');
$terms = new PaymentTermsDraft(30, [['agency_id' => $serviceIds[1], 'days' => 15], ['agency_id' => $serviceIds[0], 'days' => 0]]);
check(array_column($terms->agencies, 'agency_id') === [$serviceIds[0], $serviceIds[1]], 'Agencies sorted canonically');
$jan31 = BusinessDate::on('2031-01-31');
check($terms->dueDate($jan31, null)['due_date']->value === '2031-01-31' && ! $terms->dueDate($jan31, null)['missing'], 'Direct sale due same day');
check($terms->dueDate($jan31, $serviceIds[0])['due_date']->value === '2031-01-31' && $terms->dueDate($jan31, $serviceIds[0])['days'] === 0, 'Agency with term 0');
check($terms->dueDate($jan31, $serviceIds[1])['due_date']->value === '2031-02-15', 'Agency override replaces general term');
check($terms->dueDate($jan31, $serviceIds[2])['due_date']->value === '2031-03-02', 'Other agency uses general term');
$noDefault = new PaymentTermsDraft(null, [['agency_id' => $serviceIds[1], 'days' => 15]]);
check($noDefault->dueDate($jan31, $serviceIds[2])['due_date']->value === '2031-01-31' && $noDefault->dueDate($jan31, $serviceIds[2])['missing'] === true, 'Agency without general term falls back to invoice date and warns');
check($noDefault->dueDate($jan31, $serviceIds[1])['missing'] === false, 'Agency with own term does not warn even without general term');
check($noDefault->dueDate($jan31, null)['missing'] === false, 'Direct sale never warns');
foreach ([
    fn () => new PaymentTermsDraft(-1, []),
    fn () => new PaymentTermsDraft(181, []),
    fn () => new PaymentTermsDraft(10, [['agency_id' => 'bad', 'days' => 10]]),
    fn () => new PaymentTermsDraft(10, [['agency_id' => $serviceIds[0], 'days' => -1]]),
    fn () => new PaymentTermsDraft(10, [['agency_id' => $serviceIds[0], 'days' => 181]]),
    fn () => new PaymentTermsDraft(10, [['agency_id' => $serviceIds[0], 'days' => 10], ['agency_id' => $serviceIds[0], 'days' => 20]]),
] as $badTerms) {
    fails($badTerms, $invalid);
}

// Converted in parts, each one with what preceded it, the pesos add up to the whole.
foreach (['58.98765432', '60.5', '0.33333333', '99.99999999'] as $value) {
    $partial = new ExchangeRate($value);
    foreach ([[101, 101, 101], [6500, 3499, 1], [1, 1, 1, 1, 1, 1, 1], [999, 12345, 7, 100_000_000]] as $parts) {
        $converted = $preceding = 0;
        foreach ($parts as $part) {
            [$pesos] = $partial->allocate([$part], $preceding);
            check(abs($pesos - $part * (float) $value) < 1.0, 'Every part stays within one cent');
            $converted += $pesos;
            $preceding += $part;
        }
        check($converted === $partial->pesos(array_sum($parts)), 'Parts of '.$value);
    }
}

// The document takes field by field what the invoice saved. Anything else, known or new, stays out.
$company = ['trade_name' => 'Marca <b>Sintética</b>', 'legal_name' => 'Sintética SRL', 'tax_id' => '000-1', 'address' => '', 'phone' => '809-555-0100', 'email' => '', 'website' => ''];
$line = static fn (int $n, array $changes = []): array => [
    'service_id'    => 'SECRETO-ID', 'type' => 'transfer', 'reservation_id' => 'SECRETO-ID', 'reservation_code' => sprintf('R-%06d', $n), 'branch_id' => 'SECRETO-SUCURSAL', 'agency_reference' => null,
    'holder_name'   => 'Íñigo Muñoz <script>', 'service_date' => '2026-01-10', 'description' => 'Traslado: Aeropuerto → Hotel', 'charge_unit' => 'service', 'quantity' => 3, 'base_amount' => '1234.50',
    'supplier_name' => 'SECRETO-PROVEEDOR', 'cost_amount' => 'SECRETO-COSTO', 'internal_notes' => 'SECRETO-NOTA', 'tax_treatment' => 'exempt', 'tax_amount' => '0.00', 'total_amount' => '1234.50', ...$changes];
$invoice = static fn (array $changes = []): array => [
    'id'       => 'SECRETO-ID', 'number' => 'VEN/2026/00007', 'status' => 'issued', 'entry_id' => 'SECRETO-ID', 'branch_id' => 'SECRETO-SUCURSAL', 'customer' => ['type' => 'agency', 'agency_id' => 'SECRETO-ID', 'reservation_id' => null, 'name' => 'Agencia & Cía'],
    'currency' => 'USD', 'rate' => '60.50000000', 'invoice_date' => '2026-02-28', 'due_date' => '2026-03-15', 'fortnight_start' => '2026-02-16', 'base_amount' => '1234.50', 'tax_amount' => '0.00', 'total_amount' => '1234.50',
    'notice'   => InvoiceDraft::NOTICE, 'issued_by_user_id' => 1, 'issued_by_name' => 'SECRETO-EMISOR', 'lines' => [$line(1, ['agency_reference' => 'AG-77'])], ...$changes];
$document = InvoiceDocument::of($invoice(), $company);
check(array_keys($document) === ['title', 'company', 'number', 'date', 'due_date', 'corrects', 'fortnight', 'customer_name', 'currency', 'lines', 'base_amount', 'tax_amount', 'total_amount', 'rate', 'total_pesos', 'credit', 'notice']
    && array_keys($document['lines'][0]) === ['reservation_code', 'agency_reference', 'holder_name', 'service_date', 'description', 'quantity', 'amount'], 'Exact fields of the document');
check($document['fortnight'] === ['from' => '2026-02-16', 'to' => '2026-02-28'] && $document['due_date'] === '2026-03-15' && $document['tax_amount'] === null && $document['total_pesos'] === '74687.25', 'Fortnight, due date, exempt tax and pesos at the saved rate');
$renderer = new DompdfInvoiceRenderer(new PdfPrinter(sys_get_temp_dir()));
$plain = static fn (string $text): string => (string) preg_replace('/\s+/u', '', $text);
$print = static fn (array $changes = [], array $notes = []): array => pdfPages($renderer->render(InvoiceDocument::of($invoice($changes), $company, $notes), null));
$pages = $print();
check(count($pages) === 1, 'A short invoice is one page');
foreach (['Marca <b>Sintética</b>', 'Sintética SRL', 'RNC: 000-1', '809-555-0100', 'VEN/2026/00007', 'Fecha: 28 feb 2026', 'Vence el 15 mar 2026', 'Quincena: 16 feb 2026 al 28 feb 2026', 'Moneda: USD', 'Agencia & Cía', 'R-000001', 'AG-77',
    'Íñigo Muñoz <script>', '10 ene 2026', 'Traslado: Aeropuerto → Hotel', 'Impuesto Exento', 'Total 1,234.50 USD', 'RD$ 60.50 por USD', 'Equivalente en pesos RD$ 74,687.25', InvoiceDraft::NOTICE] as $text) {
    check(str_contains($plain($pages[0]), $plain($text)), 'The invoice prints: '.$text);
}
check(! str_contains($pages[0], 'SECRETO'), 'Neither supplier, cost, internal notes, branch nor ids');
check(preg_match('/ANULADA|crédito|corrige/ui', $pages[0]) === 0, 'An invoice without notes says nothing about them');
$local = $plain($print(['currency' => 'DOP', 'rate' => null, 'fortnight_start' => null, 'total_amount' => '9999999999.99', 'lines' => [$line(1)]])[0]);
check(str_contains($local, $plain('Total RD$ 9,999,999,999.99')) && ! preg_match('/Quincena|Tasa|Equivalente/', $local), 'Pesos have no rate and a direct sale has no fortnight');
check(str_contains($plain($print(['rate' => '58.98765432'])[0]), $plain('RD$ 58.98765432 por USD')), 'The rate keeps its decimals');

// Many lines: the header on every page, whole rows and the total only at the end.
$pages = $print(['lines' => array_map(static fn (int $n): array => $line($n, ['description' => "Inicio$n ".str_repeat('texto largo ', 12)."Fin$n"]), range(1, 60))]);
$last = count($pages) - 1;
check($last >= 2, 'Several pages');
foreach ($pages as $index => $page) {
    // The totals may need a page of their own, which has no lines to head.
    check(str_contains($plain($page), 'ReservaReferenciaTitularFechaDescripciónCant.Importe') === (preg_match('/R-\d{6}/', $page) === 1) && str_contains($page, 'Factura VEN/2026/00007 · Página '.($index + 1).' de '.($last + 1)), 'Header and number of page '.($index + 1));
    check(str_contains($page, 'Equivalente en pesos') === ($index === $last), 'The total is only at the end');
    preg_match_all('/Inicio(\d+)/', $page, $starts);
    preg_match_all('/Fin(\d+)/', $page, $ends);
    check($starts[1] === $ends[1], 'No row is split');
}
check(preg_match_all('/R-\d{6}/', implode($pages)) === 60, 'Every line once');

// Credited in part: one line with the notes and their amount. The total of the invoice stays.
$credit = static fn (string $number, string $date, string $amount): array => ['number' => $number, 'note_date' => $date, 'total_amount' => $amount];
$partly = [$credit('NCR/2026/00001', '2026-03-01', '200.00'), $credit('NCR/2026/00002', '2026-03-02', '34.50')];
$text = $plain(implode($print([], $partly)));
foreach (['Notas de crédito: NCR/2026/00001 del 1 mar 2026; NCR/2026/00002 del 2 mar 2026. Importe acreditado: 234.50 USD.', 'Total 1,234.50 USD', 'Equivalente en pesos RD$ 74,687.25'] as $expected) {
    check(str_contains($text, $plain($expected)), 'A credited invoice prints: '.$expected);
}
check(! str_contains($text, 'ANULADA'), 'Credited in part is not voided');

// Voided: every page says it, with the note that left nothing to charge.
$voided = [...$partly, $credit('NCR/2026/00003', '2026-03-05', '1000.00')];
$long = ['lines' => array_map(static fn (int $n): array => $line($n), range(1, 60))];
$pages = $print($long, $voided);
check(count($pages) >= 2, 'Several voided pages');
foreach ($pages as $index => $page) {
    check(str_contains($plain($page), $plain('ANULADA por la nota de crédito NCR/2026/00003 del 5 mar 2026')) && substr_count($page, 'ANULADA') === 2, 'Voided page '.($index + 1));
}
check(str_contains($plain((string) end($pages)), $plain('Total 1,234.50 USD')) && str_contains($plain(implode($pages)), $plain('Importe acreditado: 1,234.50 USD.')), 'The original total stays');

// A credit note takes the same drawing. The reason and whoever asked or decided stay out.
$note = static fn (array $changes = []): array => [...array_diff_key($invoice(), ['fortnight_start' => true]), 'number' => 'NCR/2026/00001', 'note_date' => '2026-03-01',
    'invoice_number'                                                                                                    => 'VEN/2026/00007', 'invoice_date' => '2026-02-28', 'reason' => 'SECRETO-MOTIVO', 'requested_by_name' => 'SECRETO-SOLICITANTE', 'decided_by_name' => 'SECRETO-APROBADOR', 'obstacles' => [], ...$changes];
$document = InvoiceDocument::ofNote($note(), $company);
check(array_keys($document) === array_keys(InvoiceDocument::of($invoice(), $company)) && $document['credit'] === null && $document['corrects'] === ['number' => 'VEN/2026/00007', 'date' => '2026-02-28'], 'Exact fields of the note');
$pages = pdfPages($renderer->render($document, null));
$text = $plain(implode($pages));
foreach (['Nota de crédito NCR/2026/00001', 'Fecha: 1 mar 2026', 'Factura que corrige VEN/2026/00007 del 28 feb 2026', 'Agencia & Cía', 'R-000001', 'AG-77', 'Íñigo Muñoz <script>', 'Traslado: Aeropuerto → Hotel',
    'Base 1,234.50 USD', 'Impuesto Exento', 'Total 1,234.50 USD', 'RD$ 60.50 por USD', 'Equivalente en pesos RD$ 74,687.25', InvoiceDraft::NOTICE] as $expected) {
    check(str_contains($text, $plain($expected)), 'The note prints: '.$expected);
}
check(count($pages) === 1 && preg_match('/SECRETO|Quincena|ANULADA|Vence el/', $text) === 0, 'Neither supplier, cost, reason, people, due date nor ids');
$local = $plain(implode(pdfPages($renderer->render(InvoiceDocument::ofNote($note(['currency' => 'DOP', 'rate' => null]), $company), null))));
check(str_contains($local, $plain('Total RD$ 1,234.50')) && ! preg_match('/Tasa|Equivalente/', $local), 'A note in pesos has no rate');
check(InvoiceDocument::filename('nota-de-credito', 'NCR/2026/00001') === 'nota-de-credito-NCR-2026-00001.pdf', 'File name of the note');

// Receipt PDF: USD agency, DOP direct sale with accents and long name, and reversed without reason.
$receiptSample = static fn (array $changes = []): array => [
    'id'           => 'SECRETO-ID', 'number' => 'BCU/2026/00007', 'status' => 'registered', 'revision' => 1, 'entry_id' => 'SECRETO-ENTRY', 'branch_id' => 'branch-a',
    'customer'     => ['type' => 'agency', 'agency_id' => 'SECRETO-AGENCY', 'reservation_id' => null, 'name' => 'Agencia & Cía'],
    'method'       => 'transfer', 'currency' => 'USD', 'rate' => '60.50000000', 'amount' => '1234.50', 'unapplied_amount' => '0.00',
    'receipt_date' => '2026-02-28', 'reference' => 'TRX-2026-001', 'registered_by_user_id' => 1, 'registered_by_name' => 'Íñigo Registrador', 'reversal' => null, ...$changes,
];
$receiptDoc = ReceiptDocument::of($receiptSample(), $company);
check(array_keys($receiptDoc) === ['title', 'company', 'number', 'date', 'customer_type', 'customer_name', 'reservation_code', 'branch_id', 'method', 'reference', 'currency', 'amount', 'rate', 'total_pesos', 'registered_by_name', 'reversal_date', 'notice']
    && $receiptDoc['total_pesos'] === '74687.25' && $receiptDoc['reversal_date'] === null, 'Exact fields of the receipt document');
$receiptUsdPages = pdfPages($renderer->renderReceipt($receiptDoc, null));
$receiptUsdText = $plain(implode($receiptUsdPages));
check(count($receiptUsdPages) === 1, 'A USD receipt is one page');
foreach (['Marca <b>Sintética</b>', 'Sintética SRL', 'RNC: 000-1', '809-555-0100', 'Recibo de cobro', 'BCU/2026/00007', 'Fecha: 28 feb 2026', 'Moneda: USD', 'Agencia & Cía',
    'Transferencia', 'TRX-2026-001', 'branch-a', 'Íñigo Registrador', '1,234.50 USD', 'RD$ 60.50 por USD', 'Equivalente en pesos RD$ 74,687.25', InvoiceDraft::NOTICE] as $expected) {
    check(str_contains($receiptUsdText, $plain($expected)), 'The USD receipt prints: '.$expected);
}
check(preg_match('/SECRETO|REVERSADO|factura-que-salde/ui', $receiptUsdText) === 0, 'No secrets or reversal on a registered receipt');

$longHolder = 'Ángel María Ñúñez de la Concepción y Altagracia '.str_repeat('TildeÁÉÍÓÚÑ', 6);
$directReceipt = $receiptSample([
    'number'   => 'CJD/2026/00009', 'method' => 'cash', 'currency' => 'DOP', 'rate' => null, 'amount' => '9999999999.99', 'reference' => null,
    'customer' => ['type' => 'holder', 'agency_id' => null, 'reservation_id' => 'SECRETO-RES', 'name' => $longHolder],
]);
$receiptDopPages = pdfPages($renderer->renderReceipt(ReceiptDocument::of($directReceipt, $company, 'R-000103'), null));
$receiptDopText = $plain(implode($receiptDopPages));
foreach (['Recibo de cobro', 'CJD/2026/00009', $longHolder, 'R-000103', 'Efectivo', 'Sin referencia', 'RD$ 9,999,999,999.99', InvoiceDraft::NOTICE] as $expected) {
    check(str_contains($receiptDopText, $plain($expected)), 'The DOP direct-sale receipt prints: '.$expected);
}
check(! preg_match('/SECRETO|Tasa|Equivalente|REVERSADO/', $receiptDopText), 'A DOP receipt has no rate and no reversal');

$reversedReceipt = $receiptSample(['status' => 'reversed', 'revision' => 2, 'reversal' => ['status' => 'issued', 'reversal_date' => '2026-03-02', 'reason' => 'SECRETO-MOTIVO-REVERSO']]);
$reversedPages = pdfPages($renderer->renderReceipt(ReceiptDocument::of($reversedReceipt, $company), null));
$reversedText = $plain(implode($reversedPages));
check(str_contains($reversedText, $plain('REVERSADO el 2 mar 2026')) && substr_count($reversedPages[0], 'REVERSADO') === 2 && ! str_contains($reversedText, 'SECRETO'), 'Reversed receipt prints date without reason');
check(InvoiceDocument::filename('recibo', 'BCU/2026/00007') === 'recibo-BCU-2026-00007.pdf', 'File name of the receipt');

// Supplier invoices: what is charged next to what was agreed.
$supplied = static fn (string $id, array $change = [], array $cost = []): array => [...['service_id' => $id, 'type' => 'transfer', 'reservation_id' => null, 'route_id' => null, 'branch_id' => 'branch-a', 'supplier_id' => $id, 'service_date' => '2031-01-05',
    'execution_status'                                                                               => 'completed', 'withdrawn' => false], ...$change, 'cost' => $cost === ['none'] ? null : [...['status' => 'agreed', 'revision' => 1, 'currency' => 'DOP', 'amount' => '100.00'], ...$cost]];
[$idA, $idB] = ['00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b'];
$asked = static fn (array $amounts, ?string $number = 'F-1', ?string $reason = null, array $noShows = [], ?string $total = null, string $currency = 'DOP'): SupplierInvoiceRequest => new SupplierInvoiceRequest($idA, $number, BusinessDate::on('2031-01-20'), $currency,
    $total ?? Cents::format(array_sum(array_map(Cents::parse(...), $amounts))), SupplierInvoiceRequest::lines(array_map(static fn (string $id, string $amount): object => (object) ['service_id' => $id, 'amount' => $amount, 'cost_revision' => 1, 'no_show' => in_array($id, $noShows, true)], array_keys($amounts), $amounts)), $reason);
$pair = [$supplied($idA), $supplied($idB, [], ['amount' => '0.00'])];
$draft = new SupplierInvoiceDraft($asked([$idB => '0.00', $idA => '100.00']), $pair);
check($draft->needsApproval === false && $draft->base === 10000 && $draft->committed === 10000 && $draft->tax === 0 && $draft->branchId === 'branch-a' && array_column($draft->lines, 'tax_treatment') === ['exempt', 'exempt'], 'What was agreed');
// The same total with another split is a difference too.
check((new SupplierInvoiceDraft($asked([$idA => '99.00', $idB => '1.00'], reason: 'Motivo'), $pair))->needsApproval, 'Service by service');
check((new SupplierInvoiceDraft($asked([$idA => '100.00', $idB => '0.00'], null, 'Motivo'), $pair))->needsApproval && (new SupplierInvoiceDraft($asked([$idA => '100.00', $idB => '0.00'], 'F-1', 'Motivo', [$idA]), $pair))->needsApproval, 'Without a document, or a no-show');
check((new SupplierInvoiceDraft($asked([$idA => '100.00', $idB => '0.00']), [$pair[0], [...$pair[1], 'branch_id' => 'branch-b']]))->branchId === null, 'Several branches');
foreach ([fn () => new SupplierInvoiceDraft($asked([$idA => '99.00', $idB => '1.00']), $pair), fn ()             => new SupplierInvoiceDraft($asked([$idA => '100.00', $idB => '0.00'], reason: 'Motivo'), $pair),
    fn () => new SupplierInvoiceDraft($asked([$idA => '100.00', $idB => '0.00'], total: '100.01'), $pair), fn () => new SupplierInvoiceDraft($asked([$idA => '100.00', $idB => '0.00'], currency: 'USD'), $pair),
    fn () => $asked([$idA => '0.00']), fn ()                                                                     => $asked([$idA => '1.00'], ' '), fn () => $asked([$idA => '1.00'], "\u{200B}"), fn () => SupplierInvoiceRequest::lines([]), fn () => SupplierInvoiceRequest::lines([(object) ['service_id' => $idA]]),
    fn () => SupplierInvoiceRequest::lines(array_fill(0, 2, (object) ['service_id' => $idA, 'amount' => '1.00', 'cost_revision' => 1, 'no_show' => false])),
    fn () => SupplierInvoiceRequest::lines([(object) ['service_id' => $idA, 'amount' => '1.00', 'cost_revision' => 2_147_483_648, 'no_show' => false]]),
    fn () => $asked([$idA => '1.00'], null, "\u{200B}"),
    fn () => new ServicePeriod(BusinessDate::on('2031-01-01'), BusinessDate::on('2031-04-03')), fn () => new ServicePeriod(BusinessDate::on('2031-01-02'), BusinessDate::on('2031-01-01'))] as $invalid) {
    fails($invalid, InvalidArgumentException::class);
}
new ServicePeriod(BusinessDate::on('2031-01-01'), BusinessDate::on('2031-04-02'));
check(SupplierInvoiceRequest::key(' fá c-0 1 ') === 'FÁC-01' && SupplierInvoiceRequest::key("f\u{00A0}\u{200B}1") === 'F1' && SupplierInvoiceRequest::key('F-1') !== SupplierInvoiceRequest::key('F1'), 'Capitals and spaces do not make another number');
check(array_map(SupplierInvoiceDraft::obstacle(...), [$pair[0], $supplied($idA, [], ['status' => 'none', 'amount' => null]), $supplied($idA, [], ['status' => 'rule_pending', 'amount' => null]), $supplied($idA, [], ['status' => 'ambiguous', 'amount' => null]),
    $supplied($idA, [], ['amount' => '10000000000.00']), $supplied($idA, [], ['none'])]) === [null, 'cost_none', 'cost_rule_pending', 'cost_ambiguous', 'cost_out_of_range', 'cost_none'], 'Why it waits');
check(array_map(SupplierInvoiceDraft::isPerformed(...), [$pair[0], $supplied($idA, ['execution_status' => 'no_show']), $supplied($idA, ['execution_status' => 'pending']), $supplied($idA, ['execution_status' => 'in_progress']), $supplied($idA, ['withdrawn' => true]),
    $supplied($idA, ['supplier_id' => null])]) === [true, true, false, false, false, false], 'Only what was performed, or a no-show');

// A payment can leave an advance. The allocation order does not change the command.
$paymentDraft = static fn (array $lines, string $amount = '10.00', ?string $reference = ' REF 1 ', string $method = 'transfer'): SupplierPaymentDraft => new SupplierPaymentDraft(
    $idA, 'branch-a', 'USD', $method, BusinessDate::on('2031-01-20'), $amount, $reference, $lines);
$firstBill = (object) ['invoice_id' => $idA, 'amount' => '9.99'];
$lastBill = (object) ['invoice_id' => $idB, 'amount' => '0.01'];
check($paymentDraft([$lastBill, $firstBill]) == $paymentDraft([$firstBill, $lastBill], reference: 'REF 1'), 'Stable payment intent');
check($paymentDraft([])->box->role === 'bank_usd' && $paymentDraft([$firstBill], reference: null, method: 'cash')->box->role === 'cash_usd', 'Full and partial advances');
foreach ([[$lastBill, $lastBill], [(object) ['invoice_id'                                          => $idA, 'amount' => '0.00']], [(object) [...(array) $lastBill, 'other' => 1]],
    [(object) ['invoice_id' => 'invalid', 'amount' => '1.00']], [$lastBill, (object) ['invoice_id' => $idA, 'amount' => '10.00']], [(array) $lastBill]] as $bad) {
    fails(fn () => $paymentDraft($bad), InvalidArgumentException::class);
}
foreach ([['0.00', 'A', 'transfer'], ['0.001', 'A', 'cash'], ['1.00', null, 'transfer'], ['1.00', '4111 1111 1111 1111', 'transfer'], ['1.00', 'A', 'card']] as $bad) {
    fails(fn () => $paymentDraft([], ...$bad), InvalidArgumentException::class);
}

// Entry export: 366-day range, UTF-8 BOM, RFC 4180 quoting, spreadsheet formula neutralization and numeric negative amounts.
new EntriesExport('2024-01-01', '2024-12-31', 'sales');
foreach ([
    ['2024-01-01', '2025-01-01', null],
    ['2024-05-02', '2024-05-01', null],
    ['2024-05-01', '2024-05-02', 'Bad Journal'],
] as [$from, $to, $journal]) {
    fails(fn () => new EntriesExport($from, $to, $journal), InvalidArgumentException::class);
}
check(EntriesExport::filename('2026-12-01', '2026-12-31', 'sales') === 'asientos-2026-12-01-2026-12-31-sales.csv', 'Export filename');
foreach ([' =1+1' => "' =1+1", " \t@x" => "' \t@x", ' Traslado - ida' => ' Traslado - ida', 'A=1' => 'A=1', '' => ''] as $text => $safe) {
    check(EntriesExport::safeText((string) $text) === $safe, 'Formulas after leading blanks are neutralized');
}
$header = EntriesExport::csvHeader();
check(str_starts_with($header, "\xEF\xBB\xBF") && str_ends_with($header, "\r\n") && str_contains($header, 'Número,Fecha,Diario,Sucursal,Descripción,Código de cuenta,Nombre de cuenta,Etiqueta,Débito,Crédito,Moneda,Importe en su moneda,Tasa'), 'CSV header with BOM');
$csvRow = EntriesExport::csvLine([
    'number'       => 'VEN/2026/00001',
    'entry_date'   => '2026-12-05',
    'journal'      => 'sales',
    'branch_id'    => null,
    'description'  => "=SUM(A1), \"Cliente ÁÉÍÓÚÑ\"\nSegunda línea",
    'account_code' => null,
    'account_name' => '+Cuenta @Riesgo',
    'label'        => "\t-Etiqueta\r\n",
    'debit'        => '0.00',
    'credit'       => '12345.67',
    'currency'     => 'USD',
    'amount'       => '-200.50',
    'rate'         => '61.57441397',
]);
check(str_ends_with($csvRow, "\r\n"), 'RFC 4180 CRLF line ending');
check(str_contains($csvRow, "\"'=SUM(A1), \"\"Cliente ÁÉÍÓÚÑ\"\"\nSegunda línea\""), 'Neutralized formula, escaped quotes and newline');
check(str_contains($csvRow, ",'+Cuenta @Riesgo,"), 'Neutralized + text');
check(str_contains($csvRow, "\"'\t-Etiqueta\r\n\""), 'Neutralized tab text');
check(str_contains($csvRow, ',0.00,12345.67,USD,-200.50,61.57441397'), 'Numeric decimal dot without thousands separator and unprefixed negative amount');

// ExpenseDraft transfer maps to bank box while preserving method = transfer.
$transferExpense = new ExpenseDraft('branch-a', 'transfer', 'USD', '15.00', BusinessDate::on('2026-12-05'), 'tolls', null, 'Chofer', null, 'Peaje', 'P-1', null);
check($transferExpense->box->role === 'bank_usd' && $transferExpense->fields()['method'] === 'transfer', 'Transfer expense maps to bank journal and preserves transfer method');
check(ExpenseDraft::boxFor('branch-a', 'cash', 'DOP')->role === 'cash_dop', 'Cash box helper maps cash method');

echo "Apollo finance domain verified\n";
