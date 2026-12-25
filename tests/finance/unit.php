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
use Apollo\Finance\Domain\Fortnight;
use Apollo\Finance\Domain\InvoiceDraft;
use Apollo\Finance\Domain\InvoiceRequest;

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
check(count($catalog->accounts) === 5 + 4 * 2 && count($catalog->journals) === 5 + 4 * 2, 'One cash box per currency and branch');
check(in_array('1101-PUNTA-CANA', array_column($catalog->accounts, 'code'), true), 'The branch is part of the code');
$chart['accounts']['cost']['code'] = $chart['accounts']['income']['code'];
fails(fn () => new LedgerCatalog($chart, []), $invalid);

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
$print = static fn (array $changes = [], ?string $rate = '60.00000000'): string => (new InvoiceDraft($byHand, [$service(0, $changes)], []))->fingerprint($date, $rate);
check($print() === $print(['reservation_revision' => 7]), 'A revision that changes nothing visible keeps the fingerprint');
foreach ([['amount' => '10.11'], ['holder_name' => 'Otro'], ['service_date' => '2026-01-11'], ['agency_name' => 'Otra'], ['quantity' => 2], ['description' => 'Otro']] as $changes) {
    check($print() !== $print($changes), 'The fingerprint notices '.key($changes));
}
check($print() !== $print([], '61.00000000'), 'The fingerprint notices the rate');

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

echo "Apollo finance domain verified\n";
