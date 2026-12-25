<?php

declare(strict_types=1);

use Apollo\Finance\Application\CreditNoteDocuments;
use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\FinanceNotFound;
use Apollo\Finance\Application\FinanceOperation;
use Apollo\Finance\Application\OperationLog;
use Apollo\Identity\Contracts\AccessDenied;
use Illuminate\Support\Facades\DB;

// The PDF of a credit note, and what the notes change in the one of their invoice. It shares the helpers of invoices.php and credit-notes.php.

$noteDocuments = $app->make(CreditNoteDocuments::class);
$pdfText = static fn (array $file): string => (string) preg_replace('/\s+/u', ' ', implode(' ', pdfPages($file['pdf'])));
$versions = static fn (string $invoice): array => DB::table('apollo_finance_invoice_documents')->where('invoice_id', $invoice)->orderBy('credit_notes')->pluck('credit_notes')->all();
$three = array_map(fn (int $day, string $amount): array => $reserve($ofCosta, ['date' => '2031-01-1'.$day, 'currency' => 'USD', 'amount' => $amount]), [1, 2, 3], ['100.00', '50.00', '25.00']);
$billed = $issue($byHand(array_column($three, 'service')));

// Before any note.
$firstDownload = $uuid();
$clean = $documents->download($firstDownload, $billed['id']);
check(preg_match('/ANULADA|crédito/u', $pdfText($clean)) === 0 && $versions($billed['id']) === [0], 'No note, no mark');

// Pending or rejected: there is no document.
$first = $ask($billed['id'], [$three[0]['service']], 'MOTIVO-INTERNO');
$rejected = $ask($billed['id'], [$three[0]['service']]);
$decide($second, $rejected['approval_id'], false);
$state = [DB::table('apollo_finance_credit_note_documents')->count(), DB::table('apollo_finance_operations')->count()];
foreach ([$first, $rejected] as $without) {
    fails(fn () => $noteDocuments->download($uuid(), $without['id']), FinanceConflict::class);
}
check($documents->download($firstDownload, $billed['id']) === $clean, 'Asking changes nothing in the invoice');

// Approved: the note has its document and the invoice says how much was credited.
$approve($first);
$noted = $notes->find($first['id']);
$noteDownload = $uuid();
$file = $noteDocuments->download($noteDownload, $noted['id']);
$text = $pdfText($file);
check($file['filename'] === 'nota-de-credito-'.str_replace('/', '-', $noted['number']).'.pdf', 'File name: '.$file['filename']);
foreach (['Marca Segunda SRL', 'Nota de crédito', $noted['number'], 'Fecha: 5 dic 2031', $billed['number'].' del 15 ene 2031', 'Agencia Costa', 'Titular Factura', '100.00 USD', 'Exento', '58.98765432', 'RD$ 5,898.77', 'Documento interno sin valor fiscal.'] as $expected) {
    check(str_contains($text, $expected), 'The note prints '.$expected.': '.$text);
}
check(! str_contains($text, '50.00 USD') && preg_match('/MOTIVO|NOTA-INTERNA|8095550199|privado@|Synthetic|proveedor|costo|'.$costa.'|'.$noted['id'].'/iu', $text) === 0, 'Neither reason, people, contact, supplier, cost nor ids: '.$text);
$partial = $documents->download($uuid(), $billed['id']);
$text = $pdfText($partial);
check(str_contains($text, 'Nota de crédito: '.$noted['number'].' del 5 dic 2031. Importe acreditado: 100.00 USD.') && str_contains($text, '175.00 USD') && ! str_contains($text, 'ANULADA'), 'Credited in part: '.$text);
check($documents->download($uuid(), $billed['id']) === $partial && $versions($billed['id']) === [0, 1], 'Without more notes, the last version again');
check($documents->download($firstDownload, $billed['id']) === $clean, 'The earlier PDF stays');

// The note is fixed by its first download, and every download is recorded.
$rename('Marca Tercera', 2, 0x778899);
$noteDownloads = static fn (string $note): int => DB::table('apollo_finance_operations')->where('entity', 'credit_note_document')->where('after->note_id', $note)->count();
check($noteDocuments->download($noteDownload, $noted['id']) === $file && $noteDownloads($noted['id']) === 1, 'A retry is not another download');
check($noteDocuments->download($uuid(), $noted['id']) === $file && $noteDownloads($noted['id']) === 2, 'Later settings do not change the note');
fails(fn () => $documents->download($noteDownload, $billed['id']), FinanceConflict::class);
$frozen(fn () => DB::table('apollo_finance_credit_note_documents')->update(['created_at' => now()]));
$frozen(fn () => DB::table('apollo_finance_credit_note_documents')->delete());

// The same permission and branch as the note.
$state = [DB::table('apollo_finance_credit_note_documents')->count(), DB::table('apollo_finance_operations')->count()];
foreach ([[$member(OTHER_OPERATOR), $noted['id']], [$branchB, $noted['id']], [$member(OPERATOR), $uuid()], [$member(OPERATOR), $billed['id']]] as [$actor, $hidden]) {
    fails(fn () => $as($actor, fn () => $noteDocuments->download($uuid(), $hidden)), FinanceNotFound::class);
}
fails(fn () => $as($member(OPERATOR, null, ['reservations.view']), fn () => $noteDocuments->download($uuid(), $noted['id'])), AccessDenied::class);
check([DB::table('apollo_finance_credit_note_documents')->count(), DB::table('apollo_finance_operations')->count()] === $state, 'A refused download leaves nothing');
check($as($branchA, fn () => $noteDocuments->download($uuid(), $noted['id'])) === $file && $as($member(OPERATOR, null, ['finance.view']), fn () => $noteDocuments->download($uuid(), $noted['id'])) === $file, 'Viewing is enough');

// Downloading while a note is being approved waits for it, so the last version has its mark.
$middle = $ask($billed['id'], [$three[1]['service']]);
$during = $contend('print', ['id' => $uuid(), 'invoice' => $billed['id']], fn () => $approve($middle), 'advisory');
$latest = $documents->download($uuid(), $billed['id']);
check($during === ['pdf' => hash('sha256', $latest['pdf'])] && str_contains($pdfText($latest), 'Importe acreditado: 150.00 USD.') && $versions($billed['id']) === [0, 1, 2], 'The download waits for the approval');
// And the other way around: the approval waits, and the next download is another version.
$rest = $ask($billed['id']);
$ours = null;
$decided = $contend('decide', ['id' => $rest['approval_id'], 'decider' => $colleague], function () use ($documents, $billed, $uuid, &$ours): void {
    $ours = $documents->download($uuid(), $billed['id']);
}, 'advisory');
$voided = $documents->download($uuid(), $billed['id']);
check($decided['status'] === 'approved' && $ours === $latest && $versions($billed['id']) === [0, 1, 2, 3], 'The approval waits for the download');
$voiding = $notes->find($rest['id']);
$text = $pdfText($voided);
check(str_contains($text, 'ANULADA por la nota de crédito '.$voiding['number'].' del 5 dic 2031') && str_contains($text, 'Importe acreditado: 175.00 USD.') && str_contains($text, 'Total 175.00 USD'), 'Voided: '.$text);

// Two people download the note for the first time at once: one PDF, two records.
$ours = null;
$theirs = $contend('print-note', ['id' => $uuid(), 'note' => $voiding['id']], function () use ($noteDocuments, $voiding, $uuid, &$ours): void {
    $ours = $noteDocuments->download($uuid(), $voiding['id'])['pdf'];
}, 'advisory');
check($theirs === ['pdf' => hash('sha256', $ours)] && $noteDownloads($voiding['id']) === 2 && DB::table('apollo_finance_credit_note_documents')->where('note_id', $voiding['id'])->count() === 1, 'One PDF for both');

// A download recorded before the versions existed still returns the PDF it took.
$legacy = $uuid();
$app->make(OperationLog::class)->record($member(OPERATOR), FinanceOperation::create($legacy, 'invoice_document', 'downloaded', ['invoice_id' => $billed['id']]), null, ['invoice_id' => $billed['id'], 'revision' => 1]);
check($documents->download($legacy, $billed['id']) === $clean, 'A record without version');

// The invoice of 500 services, already voided: the mark is on every page.
$started = hrtime(true);
$pages = pdfPages($documents->download($uuid(), $large['id'])['pdf']);
$elapsed = (int) ((hrtime(true) - $started) / 1e6);
check(count($pages) > 10 && array_filter($pages, static fn (string $page): bool => substr_count($page, 'ANULADA') !== 2) === [] && $elapsed < 30000, "Voided PDF of 500 lines: $elapsed ms");
echo 'Voided PDF of 500 lines: '.count($pages)." pages, $elapsed ms\n";
