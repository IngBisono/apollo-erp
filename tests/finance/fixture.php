<?php

declare(strict_types=1);

use Apollo\Finance\Application\ExchangeRates;
use Apollo\Finance\Application\Periods;
use Apollo\Finance\Application\PostEntry;
use Apollo\Finance\Domain\AccountingMonth;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Finance\Domain\ExchangeRate;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Str;

require __DIR__.'/support.php';

/** @var array{user_id: int, membership_id: string} $input */
$input = json_decode(file_get_contents('php://stdin'), true, flags: JSON_THROW_ON_ERROR);
$company = financeCompany('Synthetic HTTP finance company', 'DOP');
config(['apollo.operator_id' => 'operator-a']);
check(Artisan::call('apollo:finance:provision', ['company' => (string) $company, '--branch' => ['branch-a', 'branch-b']]) === 0, 'Provisioned');
$app->instance(OperatorAccess::class, new FinanceActor(new AuthorizedActor($input['user_id'], $input['membership_id'], 'operator-a', null, ['finance.view', 'finance.treasury'])));
$rate = (string) Str::uuid();
$app->make(ExchangeRates::class)->propose($rate, BusinessDate::on('2031-05-01'), new ExchangeRate('60.5'));
$app->make(ExchangeRates::class)->approve((string) Str::uuid(), $rate, 1);
$app->make(Periods::class)->open((string) Str::uuid(), new AccountingMonth('2031-05'));
$entry = static fn (?string $branch, string $journal, string $debit, string $currency): string => app(PostEntry::class)->post((string) Str::uuid(),
    new EntryDraft($journal, BusinessDate::on('2031-05-01'), $currency, 'Asiento sintético',
        [EntryLine::debit($debit, '100.00', 'Total'), EntryLine::credit('income', '100.00', 'Servicio')], $branch))['id'];
echo json_encode(['rate' => $rate, 'shared' => $entry(null, 'sales', 'receivable', 'USD'), 'branch_a' => $entry('branch-a', 'cash_dop', 'cash_dop', 'DOP'),
    'branch_b'           => $entry('branch-b', 'cash_dop', 'cash_dop', 'DOP')], JSON_THROW_ON_ERROR);
exit;
