<?php

declare(strict_types=1);

use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\FinanceNotFound;
use Apollo\Finance\Application\ReceiptDocuments;
use Apollo\Identity\Contracts\AccessDenied;
use Illuminate\Support\Facades\DB;

// The PDF of a receipt: DOP, USD, reversed, branch scope, permissions, audit and contention.
// Wrapped in a closure so no local variable collides with the other files included by integration.php.
(static function () use (
    $app,
    $as,
    $branchA,
    $branchB,
    $clock,
    $contend,
    $costa,
    $decide,
    $frozen,
    $member,
    $receive,
    $rename,
    $reserve,
    $second,
    $takeBack,
    $uuid,
): void {
    $receiptDocuments = $app->make(ReceiptDocuments::class);
    $pdfText = static fn (array $file): string => (string) preg_replace('/\s+/u', ' ', implode(' ', pdfPages($file['pdf'])));
    $receiptDownloads = static fn (string $receiptId): int => DB::table('apollo_finance_operations')
        ->where('entity', 'receipt_document')
        ->where('after->receipt_id', $receiptId)
        ->count();
    $versions = static fn (string $receiptId): array => DB::table('apollo_finance_receipt_documents')
        ->where('receipt_id', $receiptId)
        ->orderBy('revision')
        ->pluck('revision')
        ->all();

    $clock->day = '2031-12-05';
    $rename('Marca Recibo SRL', 3, 0x224466);

    // 1. USD agency receipt.
    $usdReceipt = $receive(['agencyId' => $costa, 'branchId' => 'branch-a', 'method' => 'transfer', 'currency' => 'USD', 'amount' => '125.50', 'reference' => 'TRX-REC-88']);
    $usdDownloadId = $uuid();
    $usdFile = $receiptDocuments->download($usdDownloadId, $usdReceipt['id']);
    $usdText = $pdfText($usdFile);
    check($usdFile['filename'] === 'recibo-'.str_replace('/', '-', $usdReceipt['number']).'.pdf', 'Receipt filename: '.$usdFile['filename']);
    foreach (['Marca Recibo SRL', 'Recibo de cobro', $usdReceipt['number'], 'Fecha: 5 dic 2031', 'Moneda: USD', 'Agencia Costa', 'Transferencia', 'TRX-REC-88', 'branch-a', 'Synthetic finance actor', '125.50 USD', 'RD$ 70.00 por USD', 'RD$ 8,785.00', 'Documento interno sin valor fiscal.'] as $expected) {
        check(str_contains($usdText, $expected), 'USD receipt prints '.$expected.': '.$usdText);
    }
    check(preg_match('/REVERSADO|NOTA-INTERNA|8095550199|privado@|proveedor|costo|'.$costa.'|'.$usdReceipt['id'].'/iu', $usdText) === 0, 'No secrets on USD receipt: '.$usdText);

    // First download fixes company details and logo; retry does not record another download.
    $rename('Marca Cambiada', 4, 0x8899AA);
    check($receiptDocuments->download($usdDownloadId, $usdReceipt['id']) === $usdFile && $receiptDownloads($usdReceipt['id']) === 1, 'Retry returns identical PDF without extra audit');
    check($receiptDocuments->download($uuid(), $usdReceipt['id']) === $usdFile && $receiptDownloads($usdReceipt['id']) === 2, 'New download records audit and keeps fixed company details');
    fails(fn () => $as($member(OPERATOR, null, ['finance.view'], $uuid()), fn () => $receiptDocuments->download($usdDownloadId, $usdReceipt['id'])), FinanceConflict::class);

    // 2. DOP direct-sale receipt with long holder name and Spanish tildes.
    $longHolder = 'Ángel María Ñúñez de la Concepción y Altagracia '.str_repeat('CamiónAño', 4);
    $directSale = $reserve(['holder_name' => $longHolder, 'branch_id' => 'branch-b'], ['date' => '2031-01-03', 'currency' => 'DOP', 'amount' => '1500.00']);
    $directCode = (string) DB::table('apollo_reservations')->where('id', $directSale['reservation'])->value('code');
    // supplier-payments.php closes branch-b's DOP cash box through 2032-04-05 (and closes 2032-04), so use branch-b's DOP bank box.
    $dopReceipt = $receive(['agencyId' => null, 'reservationId' => $directSale['reservation'], 'branchId' => 'branch-b', 'method' => 'transfer', 'currency' => 'DOP', 'amount' => '1500.00', 'reference' => 'TRX-REC-89']);
    $dopFile = $receiptDocuments->download($uuid(), $dopReceipt['id']);
    $dopText = $pdfText($dopFile);
    foreach (['Marca Cambiada', 'Recibo de cobro', $dopReceipt['number'], 'Transferencia', 'TRX-REC-89', 'branch-b', $longHolder, $directCode, 'RD$ 1,500.00', 'Documento interno sin valor fiscal.'] as $expected) {
        check(str_contains($dopText, $expected), 'DOP direct-sale receipt prints '.$expected.': '.$dopText);
    }
    check(preg_match('/Tasa|Equivalente en pesos|REVERSADO/u', $dopText) === 0, 'DOP receipt omits rate and reversal');

    // 3. Reversing creates revision 2 marked REVERSADO with date, omits internal reason, preserves revision 1 for old operation_id.
    $clock->day = '2031-12-06';
    $decide($second, $takeBack($usdReceipt['id'])['id'], true);
    $reversedDownloadId = $uuid();
    $reversedFile = $receiptDocuments->download($reversedDownloadId, $usdReceipt['id']);
    $reversedText = $pdfText($reversedFile);
    check($reversedFile !== $usdFile && $versions($usdReceipt['id']) === [1, 2], 'Reversal produces version 2');
    check(str_contains($reversedText, 'REVERSADO el 6 dic 2031') && substr_count($reversedText, 'REVERSADO') === 2, 'Reversed PDF shows REVERSADO and date: '.$reversedText);
    check(! str_contains($reversedText, 'Se registró dos veces'), 'Internal reversal reason is never printed');
    check($receiptDocuments->download($usdDownloadId, $usdReceipt['id']) === $usdFile, 'Old operation_id still returns version 1');
    check($receiptDocuments->download($uuid(), $usdReceipt['id']) === $reversedFile && $receiptDownloads($usdReceipt['id']) === 4, 'Subsequent downloads return version 2 and record audit');

    // Append-only enforcement on apollo_finance_receipt_documents.
    $frozen(fn () => DB::table('apollo_finance_receipt_documents')->update(['created_at' => now()]));
    $frozen(fn () => DB::table('apollo_finance_receipt_documents')->delete());

    // 4. Permissions and branch/operator isolation.
    $beforeCounts = [DB::table('apollo_finance_receipt_documents')->count(), DB::table('apollo_finance_operations')->count()];
    foreach ([[$member(OTHER_OPERATOR), $usdReceipt['id']], [$branchB, $usdReceipt['id']], [$branchA, $dopReceipt['id']], [$member(OPERATOR), $uuid()]] as [$actor, $hidden]) {
        fails(fn () => $as($actor, fn () => $receiptDocuments->download($uuid(), $hidden)), FinanceNotFound::class);
    }
    fails(fn () => $as($member(OPERATOR, null, ['reservations.view']), fn () => $receiptDocuments->download($uuid(), $usdReceipt['id'])), AccessDenied::class);
    check([DB::table('apollo_finance_receipt_documents')->count(), DB::table('apollo_finance_operations')->count()] === $beforeCounts, 'Denied download records nothing');
    check($as($branchA, fn () => $receiptDocuments->download($uuid(), $usdReceipt['id'])) === $reversedFile
        && $as($member(OPERATOR, null, ['finance.view']), fn () => $receiptDocuments->download($uuid(), $usdReceipt['id'])) === $reversedFile, 'Viewing within branch scope is enough');

    // 5. Concurrent download + reversal and concurrent first downloads.
    $raceReceipt = $receive(['agencyId' => $costa, 'branchId' => 'branch-a', 'method' => 'cash', 'currency' => 'DOP', 'amount' => '45.00', 'reference' => null]);
    $raceApproval = $takeBack($raceReceipt['id']);
    $during = $contend('receipt', ['id' => $uuid(), 'receipt' => $raceReceipt['id']], fn () => $decide($second, $raceApproval['id'], true), 'advisory');
    $latest = $receiptDocuments->download($uuid(), $raceReceipt['id']);
    check($during === ['pdf' => hash('sha256', $latest['pdf'])] && str_contains($pdfText($latest), 'REVERSADO el 6 dic 2031') && $versions($raceReceipt['id']) === [2], 'Download waits for reversal and gets version 2');

    $pairReceipt = $receive(['agencyId' => $costa, 'branchId' => 'branch-a', 'method' => 'cash', 'currency' => 'DOP', 'amount' => '55.00', 'reference' => null]);
    $ours = null;
    $theirs = $contend('receipt', ['id' => $uuid(), 'receipt' => $pairReceipt['id']], function () use ($receiptDocuments, $pairReceipt, $uuid, &$ours): void {
        $ours = $receiptDocuments->download($uuid(), $pairReceipt['id'])['pdf'];
    }, 'advisory');
    check($theirs === ['pdf' => hash('sha256', $ours)] && $receiptDownloads($pairReceipt['id']) === 2 && count($versions($pairReceipt['id'])) === 1, 'Two concurrent first downloads produce one PDF and two audit records');

    $clock->day = '2031-12-05';
})();
