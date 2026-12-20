<?php

declare(strict_types=1);

use Apollo\Rates\Application\TransferRateCommand;
use Apollo\Rates\Contracts\TransferRateSearch;
use Apollo\Rates\Domain\TransferTerms;

require dirname(__DIR__).'/identity/support.php';
$loader->addPsr4('Apollo\\Rates\\', $root.'/modules/Apollo/Rates/src');

$id = '00000000-0000-4000-8000-000000000013';
$terms = fn (string $amount, ?string $end = '2030-03-02', bool $bothDirections = false): TransferTerms => new TransferTerms(
    $id, $id, 'private', 'SUV', 4, 'service', 'USD', $amount, '2030-03-01', $end, null, true, $bothDirections,
);
foreach (['0.10', '9999999999.99'] as $amount) {
    check($terms($amount)->fields()['amount'] === $amount, 'Exact fixed-point string');
}
check($terms('10.00', '2030-03-02', false)->fields()['applies_both_directions'] === false, 'Default direction is one-way');
check($terms('10.00', '2030-03-02', true)->fields()['applies_both_directions'] === true, 'Bidirectional flag recorded in terms');
foreach (['0.00', '-0.10', '1e2', '01.00', '45', '10000000000.00'] as $invalid) {
    fails(fn () => $terms($invalid), InvalidArgumentException::class);
}
fails(fn () => $terms('2.50', '2030-03-01'), InvalidArgumentException::class);
fails(fn () => $terms('2.50', '2030-02-29'), InvalidArgumentException::class);
fails(fn () => new TransferRateSearch($id, $id, '2030-03-01', 'private', 0), InvalidArgumentException::class);
fails(fn () => new TransferRateSearch($id, $id, "2030-03-01\0", 'private', 4), InvalidArgumentException::class);
fails(fn () => new TransferRateSearch($id, $id, '2030-03-01', 'private', 4, null, 'local'), InvalidArgumentException::class);
check((new TransferRateSearch($id, $id, '2030-03-01', 'private', 4))->direction === TransferRateSearch::DIRECTION_ARRIVAL, 'Search defaults to arrival');
check((new TransferRateSearch($id, $id, '2030-03-01', 'private', 4, null, TransferRateSearch::DIRECTION_DEPARTURE))->direction === 'departure', 'Search accepts departure direction');
fails(fn () => new TransferTerms($id, $id, 'private', "SUV\u{0085}", 4, 'service', 'USD', '10.00', '2030-03-01', null, null, true), InvalidArgumentException::class);
$command = new TransferRateCommand($id, $id, 0, $terms('0.10'));
check($command->fingerprint() === '87234637b13ced8303fc914a467debd07f80d71edb0b86e48b143cfc58e0a550', 'One-way command preserves legacy fingerprint without applies_both_directions');
check($command->fingerprint() !== (new TransferRateCommand($id, $id, 0, $terms('0.11')))->fingerprint(), 'Amount is part of intent.');
check($command->fingerprint() !== (new TransferRateCommand($id, $id, 0, $terms('0.10', '2030-03-02', true)))->fingerprint(), 'applies_both_directions is part of intent.');

echo "Apollo transfer rates domain verified\n";
