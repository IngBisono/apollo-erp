<?php

declare(strict_types=1);

use Apollo\Finance\Application\FinanceOperation;
use Apollo\Finance\Application\LedgerCatalog;
use Apollo\Finance\Application\LedgerPosting;
use Apollo\Finance\Domain\AccountingMonth;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Finance\Domain\ExchangeRate;

require dirname(__DIR__).'/identity/support.php';
$loader->addPsr4('Apollo\\Finance\\', $root.'/modules/Apollo/Finance/src');
$invalid = InvalidArgumentException::class;

// Amounts are exact strings: no exponent, sign, thousands separator or missing decimal.
check(Cents::parse('9999999999.99') === 999_999_999_999 && Cents::format(-105) === '-1.05' && Cents::format(7) === '0.07', 'Exact cents');
foreach (['1', '1.5', '1.005', '01.00', '-1.00', '1e2', "1.00\n", '10000000000.00', '1,000.00'] as $amount) {
    fails(fn () => Cents::parse($amount), $invalid);
}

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

// The provisional catalog creates cash and banks per branch.
$chart = require $root.'/modules/Apollo/Finance/config/finance.php';
$catalog = new LedgerCatalog($chart, ['punta-cana', 'santo-domingo']);
check(count($catalog->accounts) === 5 + 4 * 2 && count($catalog->journals) === 4 + 4 * 2, 'One cash box per currency and branch');
check(in_array('1101-PUNTA-CANA', array_column($catalog->accounts, 'code'), true), 'The branch is part of the code');
$chart['accounts']['cost']['code'] = $chart['accounts']['income']['code'];
fails(fn () => new LedgerCatalog($chart, []), $invalid);

echo "Apollo finance domain verified\n";
