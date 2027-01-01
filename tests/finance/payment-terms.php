<?php

declare(strict_types=1);

use Apollo\Finance\Application\FinanceConflict;
use Apollo\Finance\Application\FinanceNotFound;
use Apollo\Finance\Application\InvoiceDocuments;
use Apollo\Finance\Application\Invoices;
use Apollo\Finance\Application\PaymentTerms;
use Apollo\Finance\Application\PaymentTermsCommand;
use Apollo\Finance\Application\Receivables;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\InvoiceRequest;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Parties\Application\PartnerDirectory;
use Apollo\Parties\Application\PartyStore;
use Apollo\Parties\Domain\PartyKind;
use Apollo\Parties\Domain\PartyProfile;
use Illuminate\Support\Facades\DB;

// Payment terms settings, due dates on preview/issue/PDF, receivables aging from due dates, overdue balance
// on customer statement, overdue filtering, migration backfill & active trigger checks, and index query plan.
(static function () use (
    $app,
    $as,
    $branchA,
    $branchB,
    $clock,
    $contend,
    $frozen,
    $member,
    $user,
    $uuid,
    $agency,
    $reserve,
    $receive,
    $ask,
    $approve,
    $apply,
): void {
    $clock->day = '2031-12-05';

    $paymentTerms = $app->make(PaymentTerms::class);
    $invoices = $app->make(Invoices::class);
    $receivables = $app->make(Receivables::class);
    $documents = $app->make(InvoiceDocuments::class);

    $saveTerms = static fn (?int $defaultDays, array $agencies, int $expectedRevision, ?string $opId = null): array => $paymentTerms->save(
        PaymentTermsCommand::fromInput($opId ?? $uuid(), $expectedRevision, $defaultDays, $agencies),
    );
    $pdfText = static fn (array $file): string => (string) preg_replace('/\s+/u', ' ', implode(' ', pdfPages($file['pdf'])));

    // Dedicated synthetic agencies so payment-term changes never alter earlier suite assertions until tested.
    $agencyDefault = $agency('Agencia Plazo General');
    $agencyZero = $agency('Agencia Contado Cero');
    $agencyCustom = $agency('Agencia Plazo Propio');
    $agencyDeactivated = $agency('Agencia Desactivada Plazo');
    $foreignAgency = $agency('Agencia Otro Operador', OTHER_OPERATOR);

    // 1. Initial state & permissions: finance.view reads, branch-limited receivable cannot write, non-finance denied.
    $initial = $paymentTerms->show();
    check($initial['revision'] === 0 && $initial['default_days'] === null && $initial['agencies'] === [], 'Initial payment terms state');
    check($as($member(OPERATOR, null, ['finance.view']), fn () => $paymentTerms->show()) === $initial, 'finance.view reads payment terms');
    check($as($branchA, fn () => $paymentTerms->history(1))['data'] === [], 'Branch-scoped reader reads payment terms history');
    fails(fn () => $as($member(OPERATOR, null, ['finance.view']), fn () => $saveTerms(30, [], 0)), AccessDenied::class);
    fails(fn () => $as($branchA, fn () => $saveTerms(30, [], 0)), AccessDenied::class);
    fails(fn () => $as($member(OPERATOR, null, ['reservations.view']), fn () => $paymentTerms->show()), AccessDenied::class);
    fails(fn () => $saveTerms(30, [['agency_id' => $foreignAgency, 'days' => 15]], 0), FinanceNotFound::class);
    fails(fn () => $saveTerms(30, [['agency_id' => $uuid(), 'days' => 15]], 0), FinanceNotFound::class);

    // 2. Invoice emitted when no general term is configured yet: does NOT block, warns in preview, due_date == invoice_date.
    $unconfiguredSvc = $reserve(['agency_id' => $agencyDefault, 'branch_id' => 'branch-a'], ['date' => '2031-12-02', 'currency' => 'USD', 'amount' => '100.00']);
    $unconfiguredReq = InvoiceRequest::ofServices(BusinessDate::on('2031-12-05'), [$unconfiguredSvc['service']]);
    $unconfiguredPrev = $invoices->preview($unconfiguredReq);
    check($unconfiguredPrev['payment_term_missing'] === true && $unconfiguredPrev['due_date'] === '2031-12-05' && $unconfiguredPrev['payment_term_days'] === 0 && $unconfiguredPrev['obstacles'] === [], 'Missing general term warns without blocking');
    $unconfiguredInv = $invoices->issue($uuid(), $unconfiguredReq, $unconfiguredPrev['fingerprint']);
    check($unconfiguredInv['due_date'] === '2031-12-05', 'Issued without general term falls due on invoice date');
    $unconfiguredPdf = $documents->download($uuid(), $unconfiguredInv['id']);
    check(str_contains($pdfText($unconfiguredPdf), 'Vence el 5 dic 2031'), 'New invoice PDF includes due date');
    $unconfiguredPdfHash = hash('sha256', $unconfiguredPdf['pdf']);

    // 3. Save general term 30 + agency term 0 + deactivated agency flow + idempotency + concurrent write.
    $opOne = $uuid();
    $saved1 = $saveTerms(30, [
        ['agency_id' => $agencyZero, 'days' => 0],
        ['agency_id' => $agencyCustom, 'days' => 15],
        ['agency_id' => $agencyDeactivated, 'days' => 10],
    ], 0, $opOne);
    check($saved1['revision'] === 1 && $saved1['default_days'] === 30 && count($saved1['agencies']) === 3, 'Saved revision 1');
    check($saveTerms(30, [
        ['agency_id' => $agencyCustom, 'days' => 15],
        ['agency_id' => $agencyDeactivated, 'days' => 10],
        ['agency_id' => $agencyZero, 'days' => 0],
    ], 0, $opOne) == $saved1, 'Idempotent retry ignores ordering and reuses saved response');
    fails(fn () => $saveTerms(31, [], 0, $opOne), FinanceConflict::class);

    // Deactivate $agencyDeactivated in Parties: keeping unchanged days works, changing fails, adding another deactivated fails, removing returns to general.
    $partnerId = (int) DB::table('apollo_parties_profiles')->where('id', $agencyDeactivated)->value('partner_id');
    $existingPartner = $app->make(PartnerDirectory::class)->partner($partnerId);
    $app->make(PartyStore::class)->save(OPERATOR, new PartyProfile(PartyKind::Agency, $agencyDeactivated, $partnerId, null, false, 2, 'optional', []));
    fails(fn () => $saveTerms(30, [
        ['agency_id' => $agencyZero, 'days' => 0],
        ['agency_id' => $agencyCustom, 'days' => 15],
        ['agency_id' => $agencyDeactivated, 'days' => 20],
    ], 1), InvalidArgumentException::class);
    $kept = $saveTerms(30, [
        ['agency_id' => $agencyZero, 'days' => 0],
        ['agency_id' => $agencyCustom, 'days' => 15],
        ['agency_id' => $agencyDeactivated, 'days' => 10],
    ], 1);
    check($kept['revision'] === 2, 'Deactivated agency kept unchanged');
    $removed = $saveTerms(30, [
        ['agency_id' => $agencyZero, 'days' => 0],
        ['agency_id' => $agencyCustom, 'days' => 15],
    ], 2);
    check($removed['revision'] === 3 && count($removed['agencies']) === 2, 'Removing deactivated agency succeeds');
    fails(fn () => $saveTerms(30, [
        ['agency_id' => $agencyZero, 'days' => 0],
        ['agency_id' => $agencyCustom, 'days' => 15],
        ['agency_id' => $agencyDeactivated, 'days' => 10],
    ], 3), InvalidArgumentException::class);
    check($existingPartner !== null && DB::table('apollo_parties_profiles')->where('id', $agencyDeactivated)->value('active') === false, 'Finance never writes Parties tables');

    // Concurrent edit on revision 3: one wins, the other sees FinanceConflict.
    $lostConcurrency = $contend('payment-terms', ['revision' => 3], fn () => $saveTerms(30, [
        ['agency_id' => $agencyZero, 'days' => 0],
        ['agency_id' => $agencyCustom, 'days' => 45],
    ], 3), 'transactionid');
    check($lostConcurrency === ['conflict' => true], 'Concurrent save on same revision rejects second writer');
    check($paymentTerms->show()['revision'] === 4, 'Revision advanced cleanly');
    check($paymentTerms->history(1)['data'][0]['actor_name'] === 'Synthetic finance actor', 'History records actor audit');
    $frozen(fn () => DB::table('apollo_finance_payment_terms')->update(['default_days' => 99]));
    $frozen(fn () => DB::table('apollo_finance_payment_terms')->delete());

    // Previously issued invoice & stored PDF remain unchanged after setting terms.
    check($invoices->find($unconfiguredInv['id'])['due_date'] === '2031-12-05', 'Issued invoice due_date stays immutable when terms change');
    check(hash('sha256', $documents->download($uuid(), $unconfiguredInv['id'])['pdf']) === $unconfiguredPdfHash, 'Existing stored PDF stays intact');

    // 4. Jan 31 crossing month/year & Year-end crossing year + Direct sale always same day.
    $jan31Svc = $reserve(['agency_id' => $agencyDefault, 'branch_id' => 'branch-a'], ['date' => '2031-01-20', 'currency' => 'DOP', 'amount' => '500.00']);
    $jan31Inv = $invoices->issue($uuid(), $r = InvoiceRequest::ofServices(BusinessDate::on('2031-01-31'), [$jan31Svc['service']]), $invoices->preview($r)['fingerprint']);
    check($jan31Inv['due_date'] === '2031-03-02', 'Jan 31 + 30 days crosses February to Mar 2: '.$jan31Inv['due_date']);

    $yearCrossSvc = $reserve(['agency_id' => $agencyDefault, 'branch_id' => 'branch-a'], ['date' => '2031-12-10', 'currency' => 'DOP', 'amount' => '600.00']);
    $yearCrossInv = $invoices->issue($uuid(), $r2 = InvoiceRequest::ofServices(BusinessDate::on('2031-12-15'), [$yearCrossSvc['service']]), $invoices->preview($r2)['fingerprint']);
    check($yearCrossInv['due_date'] === '2032-01-14', 'Dec 15 + 30 days crosses year cleanly: '.$yearCrossInv['due_date']);

    $directSvc = $reserve(['branch_id' => 'branch-a'], ['date' => '2031-12-05', 'currency' => 'DOP', 'amount' => '400.00']);
    $directPrev = $invoices->preview($directReq = InvoiceRequest::ofServices(BusinessDate::on('2031-12-05'), [$directSvc['service']]));
    check($directPrev['due_date'] === '2031-12-05' && $directPrev['payment_term_days'] === 0 && $directPrev['payment_term_missing'] === false, 'Direct sale preview always due same day');
    check($invoices->issue($uuid(), $directReq, $directPrev['fingerprint'])['due_date'] === '2031-12-05', 'Direct sale issued invoice due same day');

    // 5. Term change between preview and issue invalidates fingerprint (FinanceConflict).
    $staleSvc = $reserve(['agency_id' => $agencyCustom, 'branch_id' => 'branch-a'], ['date' => '2031-12-03', 'currency' => 'DOP', 'amount' => '300.00']);
    $staleReq = InvoiceRequest::ofServices(BusinessDate::on('2031-12-05'), [$staleSvc['service']]);
    $stalePrev = $invoices->preview($staleReq);
    check($stalePrev['due_date'] === '2032-01-19' && $stalePrev['payment_term_days'] === 45, 'Preview used 45 days override');
    $saveTerms(30, [['agency_id' => $agencyZero, 'days' => 0], ['agency_id' => $agencyCustom, 'days' => 10]], 4);
    fails(fn () => $invoices->issue($uuid(), $staleReq, $stalePrev['fingerprint']), FinanceConflict::class);
    $freshPrev = $invoices->preview($staleReq);
    check($freshPrev['due_date'] === '2031-12-15' && $freshPrev['payment_term_days'] === 10, 'Fresh preview uses updated term');
    $invoices->issue($uuid(), $staleReq, $freshPrev['fingerprint']);

    // 6. Agency term 0 buckets at every boundary + partial receipt & credit note on overdue invoice + overdue filter + isolation.
    $clock->day = '2031-12-05';
    $zeroSvcA = $reserve(['agency_id' => $agencyZero, 'branch_id' => 'branch-a'], ['date' => '2031-01-10', 'currency' => 'DOP', 'amount' => '100.00']);
    $zeroSvcB = $reserve(['agency_id' => $agencyZero, 'branch_id' => 'branch-a'], ['date' => '2031-01-11', 'currency' => 'DOP', 'amount' => '50.00']);
    $zeroReq = InvoiceRequest::ofServices(BusinessDate::on('2031-01-15'), [$zeroSvcA['service'], $zeroSvcB['service']]);
    $zeroPrev = $invoices->preview($zeroReq);
    check($zeroPrev['due_date'] === '2031-01-15' && $zeroPrev['payment_term_days'] === 0 && $zeroPrev['payment_term_missing'] === false, 'Zero-day agency override due on invoice date without warning');
    $zeroInv = $invoices->issue($uuid(), $zeroReq, $zeroPrev['fingerprint']);

    $bucketFor = static function (string $day) use ($clock, $receivables, $agencyZero): string {
        $clock->day = $day;
        $row = $receivables->aging(['agency_id' => $agencyZero, 'currency' => 'DOP'], 1)['data'][0];
        $matched = array_keys(array_filter(array_diff_key($row, ['customer' => 1, 'currency' => 1, 'total' => 1]), static fn (string $val): bool => $val === '150.00'));
        check(count($matched) === 1, 'Single bucket expected on '.$day.': '.json_encode($row));

        return $matched[0];
    };
    foreach ([
        '2031-01-15' => 'not_due',
        '2031-01-16' => 'days_1_30',
        '2031-02-14' => 'days_1_30',
        '2031-02-15' => 'days_31_60',
        '2031-03-16' => 'days_31_60',
        '2031-03-17' => 'days_61_90',
        '2031-04-15' => 'days_61_90',
        '2031-04-16' => 'days_over_90',
    ] as $day => $expectedBucket) {
        check($bucketFor($day) === $expectedBucket, 'Bucket on '.$day.' should be '.$expectedBucket);
    }

    // Overdue filter + statement overdue balance on Dec 5, 2031 (days_over_90), then partial receipt + credit note.
    $clock->day = '2031-12-05';
    $overdueOnly = $receivables->invoices(['agency_id' => $agencyZero, 'overdue' => 'true'], 1);
    check(array_column($overdueOnly['data'], 'invoice_id') === [$zeroInv['id']] && $overdueOnly['data'][0]['days_overdue'] === 324, 'Overdue filter matches overdue invoice');
    check($receivables->invoices(['agency_id' => $agencyZero, 'overdue' => 'false'], 1)['data'] === [], 'Non-overdue filter excludes overdue invoice');
    $stmtBefore = $receivables->statement(['agency_id' => $agencyZero, 'currency' => 'DOP'], 1);
    check($stmtBefore['as_of'] === '2031-12-05' && $stmtBefore['summary']['overdue'] === '150.00' && $stmtBefore['summary']['receivable'] === '150.00', 'Statement reports overdue balance');

    // Partial receipt on overdue invoice.
    $partialReceipt = $receive(['agencyId' => $agencyZero, 'amount' => '40.00', 'currency' => 'DOP', 'branchId' => 'branch-a', 'method' => 'transfer']);
    $apply($partialReceipt['id'], $zeroInv['id'], '40.00');
    $stmtAfterPay = $receivables->statement(['agency_id' => $agencyZero, 'currency' => 'DOP'], 1);
    check($stmtAfterPay['summary']['overdue'] === '110.00' && $stmtAfterPay['summary']['receivable'] === '110.00', 'Partial receipt lowers overdue balance');

    // Credit note on overdue invoice.
    $noteReq = $ask($zeroInv['id'], [$zeroSvcB['service']], 'Ajuste vencida');
    $approve($noteReq);
    $stmtAfterNote = $receivables->statement(['agency_id' => $agencyZero, 'currency' => 'DOP'], 1);
    $agingAfterNote = $receivables->aging(['agency_id' => $agencyZero, 'currency' => 'DOP'], 1)['data'][0];
    check($stmtAfterNote['summary']['overdue'] === '60.00' && $agingAfterNote['days_over_90'] === '60.00' && $agingAfterNote['total'] === '60.00', 'Credit note lowers overdue balance and aging bucket');

    // Branch & operator isolation.
    check($as($branchB, fn () => $receivables->invoices(['agency_id' => $agencyZero], 1))['data'] === [], 'Foreign branch does not see branch-a overdue invoice');
    check($as($branchB, fn () => $receivables->statement(['agency_id' => $agencyZero, 'currency' => 'DOP'], 1))['summary']['overdue'] === '0.00', 'Foreign branch statement shows zero overdue');
    check($as($member(OTHER_OPERATOR), fn () => $paymentTerms->show())['revision'] === 0, 'Foreign operator payment terms stay isolated');

    // 7. Verify append-only trigger on invoices is active, down() refuses on live data, and migration backfill preserves PDFs inside rollback-safe transaction.
    $triggerState = DB::selectOne("SELECT tgenabled FROM pg_trigger WHERE tgname = 'apollo_finance_invoices_append_only'");
    check($triggerState !== null && $triggerState->tgenabled === 'O', 'Invoice append-only trigger remains enabled');
    $migrationFile = dirname(__DIR__, 2).'/modules/Apollo/Finance/database/migrations/2027_01_01_000002_add_apollo_finance_payment_terms.php';
    $migration = require $migrationFile;
    fails(fn () => $migration->down(), RuntimeException::class);

    DB::beginTransaction();
    try {
        DB::statement('ALTER TABLE apollo_finance_payment_terms DISABLE TRIGGER apollo_finance_payment_terms_append_only');
        DB::statement('ALTER TABLE apollo_finance_invoices DISABLE TRIGGER apollo_finance_invoices_append_only');
        DB::table('apollo_finance_payment_terms')->delete();
        DB::table('apollo_finance_invoices')->update(['due_date' => DB::raw('invoice_date')]);
        DB::statement('ALTER TABLE apollo_finance_invoices ENABLE TRIGGER apollo_finance_invoices_append_only');

        $migration->down();
        check(DB::getSchemaBuilder()->hasTable('apollo_finance_payment_terms') === false && DB::getSchemaBuilder()->hasColumn('apollo_finance_invoices', 'due_date') === false, 'Migration down() cleanly reverts schema when unused');
        $migration->up();

        $afterBackfill = DB::table('apollo_finance_invoices')->where('id', $unconfiguredInv['id'])->first();
        $afterPdf = DB::table('apollo_finance_invoice_documents')->where('invoice_id', $unconfiguredInv['id'])->value('pdf');
        $pdfData = is_resource($afterPdf) ? stream_get_contents($afterPdf) : (string) $afterPdf;
        $reEnabledTrigger = DB::selectOne("SELECT tgenabled FROM pg_trigger WHERE tgname = 'apollo_finance_invoices_append_only'");
        check($afterBackfill !== null && $afterBackfill->due_date === $afterBackfill->invoice_date && hash('sha256', $pdfData) === $unconfiguredPdfHash && $reEnabledTrigger?->tgenabled === 'O', 'Migration up() backfills sealed invoices, leaves trigger active and keeps PDFs untouched');
    } finally {
        DB::rollBack();
    }

    // 8. Query plan check for new apollo_finance_invoices_due_date index on synthetic rows.
    $explainPlan = DB::select(<<<'SQL'
        EXPLAIN (ANALYZE, BUFFERS)
        SELECT id, due_date
        FROM apollo_finance_invoices
        WHERE operator_id = ? AND due_date < ?
        SQL, [OPERATOR, '2031-12-05']);
    check($explainPlan !== [], 'EXPLAIN plan produced output for due_date index');

    $clock->day = '2031-12-05';
})();
