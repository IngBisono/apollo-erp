<?php

declare(strict_types=1);

// Volume benchmark for Finance PayableServices::pending and PayableServices::exceptions over 92 days (50% invoiced,
// 5% of total changed after invoicing, with equal out-of-period history and ANALYZE). By default runs 500 and 1,000
// services (~5s); set APOLLO_SUPPLIER_VOLUME_FULL=1 to run 1,000, 5,000, 10,000 and 20,000 within PHP's default 128 MB
// memory limit. Loaded by tests/finance/integration.php.

use Apollo\Finance\Application\OperationLog;
use Apollo\Finance\Application\PayableServices;
use Apollo\Finance\Application\Periods;
use Apollo\Finance\Application\SupplierInvoices;
use Apollo\Finance\Domain\AccountingMonth;
use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\Cents;
use Apollo\Finance\Domain\FinanceClock;
use Apollo\Finance\Domain\ServicePeriod;
use Apollo\Finance\Domain\SupplierInvoiceRequest;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Parties\Application\PartnerDirectory;
use Apollo\Parties\Application\PartyStore;
use Apollo\Parties\Domain\PartnerDetails;
use Apollo\Parties\Domain\PartyKind;
use Apollo\Parties\Domain\PartyProfile;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Symfony\Component\Process\Process;
use Webkul\Security\Models\User;

if (($argv[1] ?? '') !== 'worker') {
    $full = getenv('APOLLO_SUPPLIER_VOLUME_FULL') === '1';
    $process = new Process([PHP_BINARY, __FILE__, 'worker'], timeout: $full ? 300 : 120);
    $process->run();
    echo $process->getOutput();
    if (! $process->isSuccessful()) {
        fwrite(STDERR, $process->getErrorOutput());
        throw new RuntimeException('Finance volume worker failed with exit code '.$process->getExitCode());
    }

    return;
}

require dirname(__DIR__).'/identity/support.php';
require __DIR__.'/support.php';
$app = require $root.'/apps/apollo/bootstrap.php';
$app->make(Kernel::class)->bootstrap();
set_exception_handler(static function (Throwable $error): void {
    fwrite(STDERR, $error::class.': '.$error->getMessage().' at '.basename($error->getFile()).':'.$error->getLine().PHP_EOL);
    exit(1);
});

check(str_starts_with((string) getenv('APOLLO_TEST_CONTAINER'), 'apollo-session-')
    && DB::getDriverName() === 'pgsql' && DB::getDatabaseName() === 'apollo_session_test', 'Disposable PostgreSQL required');

$full = getenv('APOLLO_SUPPLIER_VOLUME_FULL') === '1';
$volumes = $full ? [1000, 5000, 10000, 20000] : [500, 1000];

$operator = 'operator-finance-volume';
$membershipId = 'a518f09e-fe26-4bd0-90a9-be1262486379';
$user = (int) User::withoutEvents(static fn () => User::query()->forceCreate([
    'name'     => 'Synthetic finance volume actor', 'email' => Str::uuid().'@example.invalid',
    'password' => Hash::make(Str::random(32)), 'is_active' => true,
])->getKey());
$actor = new AuthorizedActor($user, $membershipId, $operator, null, ['finance.view', 'finance.payable', 'finance.treasury']);
$app->instance(OperatorAccess::class, new FinanceActor($actor));
$app->instance(FinanceClock::class, new class implements FinanceClock
{
    public function today(): BusinessDate
    {
        return BusinessDate::on('2033-04-05');
    }
});

$periods = $app->make(Periods::class);
$payables = $app->make(PayableServices::class);
$bills = $app->make(SupplierInvoices::class);
$uuid = static fn (): string => (string) Str::uuid();

$company = financeCompany('Synthetic volume finance company', 'DOP');
config(['apollo.operator_id' => $operator]);
check(Artisan::call('apollo:finance:provision', ['company' => (string) $company, '--branch' => ['branch-a', 'branch-b']]) === 0, 'Volume finance company provisioned');

foreach (['2033-01', '2033-02', '2033-03', '2033-04'] as $month) {
    $periods->open($uuid(), new AccountingMonth($month));
}

$airportId = $uuid();
$lodgingId = $uuid();
$excursionId = $uuid();
$shiftId = $uuid();

DB::table('apollo_catalog_places')->insert([
    ['operator_id' => $operator, 'id' => $airportId, 'name' => 'Aeropuerto Finanzas Vol', 'type' => 'airport', 'aliases' => '[]', 'active' => true, 'revision' => 1],
    ['operator_id' => $operator, 'id' => $lodgingId, 'name' => 'Hotel Finanzas Vol', 'type' => 'lodging', 'aliases' => '[]', 'active' => true, 'revision' => 1],
]);

$partners = $app->make(PartnerDirectory::class);
$partyStore = $app->make(PartyStore::class);
$suppliers = [];
foreach (range(1, 5) as $index) {
    $partner = $partners->create(PartyKind::Supplier, null, new PartnerDetails('Proveedor Fin Volumen '.$index, null, null, null), $user);
    $supplierId = $uuid();
    $partyStore->save($operator, new PartyProfile(PartyKind::Supplier, $supplierId, $partner->id, null, true, 1, null, ['excursion', 'transport']));
    $suppliers[] = $supplierId;
}
$suppliersSql = '{'.implode(',', $suppliers).'}';

$seedBatch = static function (int $fromN, int $toN, string $startDate = '2033-01-01', string $tag = '0', int $codeBase = 900000) use ($operator, $airportId, $lodgingId, $excursionId, $shiftId, $suppliersSql, $user, $membershipId, $bills, $uuid): void {
    DB::transaction(static function () use ($fromN, $toN, $startDate, $tag, $codeBase, $operator, $airportId, $lodgingId, $excursionId, $shiftId, $suppliersSql, $user, $membershipId): void {
        DB::insert(<<<'SQL'
            INSERT INTO apollo_reservations (
                operator_id, id, branch_id, code, type, holder_name, phone, adults, children, infants, source, revision, status
            )
            SELECT
                ?,
                ('1' || ? || '000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
                CASE WHEN n % 2 = 0 THEN 'branch-a' ELSE 'branch-b' END,
                'R-' || lpad((? + n)::text, 6, '0'),
                CASE WHEN n % 7 = 0 THEN 'excursion' ELSE 'transfer' END,
                'Titular Fin Volumen ' || n,
                '809-555-0199',
                2, 1, 0, 'office', 1, 'active'
            FROM generate_series(?::int, ?::int) AS gs(n)
            SQL, [$operator, $tag, $codeBase, $fromN, $toN]);

        DB::insert(<<<'SQL'
            INSERT INTO apollo_reservation_routes (
                operator_id, id, reservation_id, position, origin_id, destination_id, kind, mode,
                scheduled_at, business_date, rate_status, total_status
            )
            SELECT
                ?,
                ('2' || ? || '000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
                ('1' || ? || '000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
                1,
                ?::uuid,
                ?::uuid,
                'arrival',
                'private',
                ((?::date + (n % 92)) + time '09:00:00') AT TIME ZONE 'America/Santo_Domingo',
                ?::date + (n % 92),
                'pending',
                'rate_pending'
            FROM generate_series(?::int, ?::int) AS gs(n)
            WHERE n % 7 <> 0
            SQL, [$operator, $tag, $tag, $airportId, $lodgingId, $startDate, $startDate, $fromN, $toN]);

        DB::insert(<<<'SQL'
            INSERT INTO apollo_reservation_excursions (
                operator_id, reservation_id, excursion_id, excursion_name, service_date, shift_id, shift_name,
                shift_time, pickup_time_overridden, pickup_location_overridden, rate_status, total_status
            )
            SELECT
                ?,
                ('1' || ? || '000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
                ?::uuid,
                'Excursión Fin Volumen',
                ?::date + (n % 92),
                ?::uuid,
                'Mañana',
                '08:00:00'::time,
                false,
                false,
                'pending',
                'rate_pending'
            FROM generate_series(?::int, ?::int) AS gs(n)
            WHERE n % 7 = 0
            SQL, [$operator, $tag, $excursionId, $startDate, $shiftId, $fromN, $toN]);

        DB::insert(<<<'SQL'
            INSERT INTO apollo_operations_services (
                operator_id, id, service_type, origin, route_id, reservation_id, branch_id
            )
            SELECT
                ?,
                ('2' || ? || '000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
                CASE WHEN n % 7 = 0 THEN 'excursion' ELSE 'transfer' END,
                'reservation',
                CASE WHEN n % 7 = 0 THEN NULL ELSE ('2' || ? || '000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid END,
                ('1' || ? || '000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
                CASE WHEN n % 2 = 0 THEN 'branch-a' ELSE 'branch-b' END
            FROM generate_series(?::int, ?::int) AS gs(n)
            SQL, [$operator, $tag, $tag, $tag, $fromN, $toN]);

        DB::insert(<<<'SQL'
            INSERT INTO apollo_operations_missions (
                operator_id, id, service_type, branch_id, planning_status, execution_status,
                assignment_kind, supplier_id, revision, closed
            )
            SELECT
                ?,
                ('2' || ? || '000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
                CASE WHEN n % 7 = 0 THEN 'excursion' ELSE 'transfer' END,
                CASE WHEN n % 2 = 0 THEN 'branch-a' ELSE 'branch-b' END,
                'assigned',
                'completed',
                'supplier',
                (?::uuid[])[1 + (n % 5)],
                1,
                false
            FROM generate_series(?::int, ?::int) AS gs(n)
            SQL, [$operator, $tag, $suppliersSql, $fromN, $toN]);

        DB::insert(<<<'SQL'
            INSERT INTO apollo_operations_mission_services (operator_id, mission_id, service_id, position)
            SELECT
                ?,
                ('2' || ? || '000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
                ('2' || ? || '000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
                1
            FROM generate_series(?::int, ?::int) AS gs(n)
            SQL, [$operator, $tag, $tag, $fromN, $toN]);

        DB::insert(<<<'SQL'
            INSERT INTO apollo_operations_mission_stops (operator_id, id, mission_id, service_id, position, stop_type)
            SELECT
                ?,
                ('3' || ? || '00000' || s.pos || '-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
                ('2' || ? || '000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
                ('2' || ? || '000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
                s.pos,
                s.stop_type
            FROM generate_series(?::int, ?::int) AS gs(n)
            CROSS JOIN (VALUES (1, 'pickup'), (2, 'dropoff')) AS s(pos, stop_type)
            WHERE n % 7 <> 0
            SQL, [$operator, $tag, $tag, $tag, $fromN, $toN]);

        DB::insert(<<<'SQL'
            INSERT INTO apollo_operations_mission_events (
                operator_id, operation_id, mission_id, event_type, actor_user_id, actor_membership_id,
                fingerprint, changed_fields, after, occurred_at
            )
            SELECT
                ?,
                ('4' || ? || '000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
                ('2' || ? || '000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
                'mission_created',
                ?,
                ?::uuid,
                repeat('a', 64),
                '[]'::jsonb,
                '{"revision": 1}'::jsonb,
                now()
            FROM generate_series(?::int, ?::int) AS gs(n)
            SQL, [$operator, $tag, $tag, $user, $membershipId, $fromN, $toN]);

        DB::insert(<<<'SQL'
            INSERT INTO apollo_operations_service_costs (
                operator_id, service_id, revision, mission_id, mission_revision, status, supplier_id,
                service_date, basis, rate_id, rate_revision, currency, amount, lines, candidates, committed_at
            )
            SELECT
                ?,
                ('2' || ? || '000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
                1,
                ('2' || ? || '000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
                1,
                CASE
                    WHEN n % 2 = 0 THEN 'agreed'
                    WHEN n % 20 = 1 THEN 'none'
                    WHEN n % 20 = 3 THEN 'rule_pending'
                    WHEN n % 20 = 5 THEN 'ambiguous'
                    ELSE 'agreed'
                END,
                (?::uuid[])[1 + (n % 5)],
                ?::date + (n % 92),
                jsonb_build_object('date', (?::date + (n % 92))::text, 'kind', 'arrival', 'mode', 'private', 'adults', 2, 'children', 1, 'infants', 0),
                CASE WHEN n % 2 = 1 AND n % 20 IN (1, 5) THEN NULL ELSE ('50000000-0000-4000-8000-' || lpad(to_hex(1 + (n % 5)), 12, '0'))::uuid END,
                CASE WHEN n % 2 = 1 AND n % 20 IN (1, 5) THEN NULL ELSE 1 END,
                CASE WHEN n % 2 = 1 AND n % 20 IN (1, 5) THEN NULL ELSE 'DOP' END,
                CASE WHEN n % 2 = 1 AND n % 20 IN (1, 3, 5) THEN NULL ELSE (100 + (n % 50))::numeric(16,2) END,
                CASE WHEN n % 2 = 1 AND n % 20 IN (1, 3, 5) THEN '[]'::jsonb ELSE '[{"subtotal":"100.00"}]'::jsonb END,
                CASE WHEN n % 2 = 1 AND n % 20 = 5 THEN '[{"rate_id":"1"},{"rate_id":"2"}]'::jsonb ELSE '[]'::jsonb END,
                now()
            FROM generate_series(?::int, ?::int) AS gs(n)
            SQL, [$operator, $tag, $tag, $suppliersSql, $startDate, $startDate, $fromN, $toN]);
    });

    // Invoice half of the new services (even n) in batches up to MAX_SERVICES per supplier.
    $invoicedRows = DB::select(<<<'SQL'
        SELECT
            ('2' || ? || '000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0')) AS service_id,
            (?::uuid[])[1 + (n % 5)]::text AS supplier_id,
            ((100 + (n % 50))::numeric(16,2))::text AS amount
        FROM generate_series(?::int, ?::int) AS gs(n)
        WHERE n % 2 = 0
        ORDER BY n
        SQL, [$tag, $suppliersSql, $fromN, $toN]);

    $bySupplier = [];
    foreach ($invoicedRows as $row) {
        $bySupplier[$row->supplier_id][] = $row;
    }
    $invoiceIndex = 0;
    foreach ($bySupplier as $supplierId => $rows) {
        foreach (array_chunk($rows, SupplierInvoiceRequest::MAX_SERVICES) as $chunk) {
            $invoiceIndex++;
            $lines = array_map(static fn (stdClass $row): object => (object) [
                'service_id' => $row->service_id, 'amount' => $row->amount, 'cost_revision' => 1, 'no_show' => false,
            ], $chunk);
            $total = Cents::format(array_sum(array_map(static fn (stdClass $row): int => Cents::parse($row->amount), $chunk)));
            $bills->register($uuid(), new SupplierInvoiceRequest(
                $supplierId,
                sprintf('FV-%s-%d-%03d', $tag, $fromN, $invoiceIndex),
                BusinessDate::on('2033-04-05'),
                'DOP',
                $total,
                SupplierInvoiceRequest::lines($lines),
                null,
            ));
        }
    }

    // Mutate 5% of total services (1 in 10 of the invoiced even rows, spread across all 5 suppliers) after invoicing.
    DB::transaction(static function () use ($fromN, $toN, $startDate, $tag, $operator, $suppliersSql, $user, $membershipId): void {
        DB::insert(<<<'SQL'
            INSERT INTO apollo_operations_mission_events (
                operator_id, operation_id, mission_id, event_type, actor_user_id, actor_membership_id,
                fingerprint, changed_fields, after, occurred_at
            )
            SELECT
                ?,
                ('4' || ? || '000001-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
                ('2' || ? || '000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
                'assigned',
                ?,
                ?::uuid,
                repeat('b', 64),
                '[]'::jsonb,
                '{"revision": 2}'::jsonb,
                now()
            FROM generate_series(?::int, ?::int) AS gs(n)
            WHERE n % 2 = 0 AND ((n / 2) % 10) = (((n / 2) / 10) % 5)
            SQL, [$operator, $tag, $tag, $user, $membershipId, $fromN, $toN]);

        DB::insert(<<<'SQL'
            INSERT INTO apollo_operations_service_costs (
                operator_id, service_id, revision, mission_id, mission_revision, status, supplier_id,
                service_date, basis, rate_id, rate_revision, currency, amount, lines, candidates, committed_at
            )
            SELECT
                ?,
                ('2' || ? || '000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
                2,
                ('2' || ? || '000000-0000-4000-8000-' || lpad(to_hex(n), 12, '0'))::uuid,
                2,
                'agreed',
                (?::uuid[])[1 + (n % 5)],
                ?::date + (n % 92),
                jsonb_build_object('date', (?::date + (n % 92))::text, 'kind', 'arrival', 'mode', 'private', 'adults', 2, 'children', 1, 'infants', 0),
                ('50000000-0000-4000-8000-' || lpad(to_hex(1 + (n % 5)), 12, '0'))::uuid,
                1,
                'DOP',
                (115 + (n % 50))::numeric(16,2),
                '[{"subtotal":"115.00"}]'::jsonb,
                '[]'::jsonb,
                now()
            FROM generate_series(?::int, ?::int) AS gs(n)
            WHERE n % 2 = 0 AND ((n / 2) % 10) = (((n / 2) / 10) % 5)
            SQL, [$operator, $tag, $tag, $suppliersSql, $startDate, $startDate, $fromN, $toN]);
    });
};

$measure = static function (callable $work): array {
    gc_collect_cycles();
    DB::flushQueryLog();
    DB::enableQueryLog();
    memory_reset_peak_usage();
    $beforeMem = memory_get_usage(false);
    $started = hrtime(true);
    try {
        $result = $work();
        $elapsedMs = (int) ((hrtime(true) - $started) / 1e6);
        $log = DB::getQueryLog();
        $queries = count($log);
        $sqlMs = (int) round(array_sum(array_column($log, 'time')));
        $peakMb = round(memory_get_peak_usage(false) / 1048576, 2);
        $deltaMb = round((memory_get_peak_usage(false) - $beforeMem) / 1048576, 2);

        return ['result' => $result, 'queries' => $queries, 'ms' => $elapsedMs, 'sql_ms' => $sqlMs, 'peak_mb' => $peakMb, 'delta_mb' => $deltaMb];
    } finally {
        DB::disableQueryLog();
    }
};

$period = new ServicePeriod(BusinessDate::on('2033-01-01'), BusinessDate::on('2033-04-02'));
$pendingBaseline = null;
$exceptionsBaseline = null;
$seededUntil = 0;

foreach ($volumes as $index => $volume) {
    $seedStart = hrtime(true);
    $seedBatch($seededUntil + 1, $volume, '2033-01-01', '0', 900000);
    $seedBatch($seededUntil + 1, $volume, '2032-01-01', '9', 100000);
    DB::statement('ANALYZE apollo_reservations, apollo_reservation_routes, apollo_reservation_excursions, apollo_operations_services, apollo_operations_missions, apollo_operations_mission_services, apollo_operations_mission_stops, apollo_operations_mission_events, apollo_operations_service_costs, apollo_finance_supplier_invoices, apollo_finance_supplier_invoice_lines, apollo_finance_supplier_invoice_postings, apollo_finance_entries, accounts_account_moves, accounts_account_move_lines, apollo_finance_operations');
    $seedMs = (int) ((hrtime(true) - $seedStart) / 1e6);
    $seededUntil = $volume;

    if ($index === 0) {
        $payables->pending($period, [], 1);
        $payables->exceptions($period, null, 1);
    }

    $pendingTotal = intdiv($volume, 2);
    $pendingLastPage = intdiv($pendingTotal, OperationLog::PAGE_SIZE);
    $pendP1 = $measure(fn (): array => $payables->pending($period, [], 1));
    $pendPLast = $measure(fn (): array => $payables->pending($period, [], $pendingLastPage));
    $pendPSup = $measure(fn (): array => $payables->pending($period, ['supplier_id' => $suppliers[0]], 1));

    check(count($pendP1['result']['data']) === OperationLog::PAGE_SIZE && $pendP1['result']['has_more'] === true, "Pending page 1 full at {$volume}");
    check(count($pendPLast['result']['data']) === OperationLog::PAGE_SIZE && $pendPLast['result']['has_more'] === false, "Pending last page exact at {$volume}");
    check($payables->pending($period, [], $pendingLastPage + 1)['data'] === [], "Pending beyond last page empty at {$volume}");
    check(count($pendPSup['result']['data']) === OperationLog::PAGE_SIZE
        && array_unique(array_column(array_column($pendPSup['result']['data'], 'supplier'), 'id')) === [$suppliers[0]], "Pending supplier filter exact at {$volume}");

    if ($pendingBaseline === null) {
        $pendingBaseline = ['p1' => $pendP1['queries'], 'last' => $pendPLast['queries'], 'sup' => $pendPSup['queries']];
    } else {
        check($pendP1['queries'] === $pendingBaseline['p1'], "Pending page 1 query count constant at {$volume}: {$pendP1['queries']} vs {$pendingBaseline['p1']}");
        check($pendPLast['queries'] === $pendingBaseline['last'], "Pending last page query count constant at {$volume}: {$pendPLast['queries']} vs {$pendingBaseline['last']}");
        check($pendPSup['queries'] === $pendingBaseline['sup'], "Pending supplier query count constant at {$volume}: {$pendPSup['queries']} vs {$pendingBaseline['sup']}");
    }

    $exceptionsTotal = intdiv($volume * 5, 100);
    $exceptionsLastPage = intdiv($exceptionsTotal, OperationLog::PAGE_SIZE);
    $excP1 = $measure(fn (): array => $payables->exceptions($period, null, 1));
    $excPLast = $measure(fn (): array => $payables->exceptions($period, null, $exceptionsLastPage));
    $excPSup = $measure(fn (): array => $payables->exceptions($period, $suppliers[0], 1));

    $expectedSupExc = min(OperationLog::PAGE_SIZE, intdiv($exceptionsTotal, 5));
    check(count($excP1['result']['data']) === OperationLog::PAGE_SIZE && $excP1['result']['has_more'] === ($exceptionsLastPage > 1), "Exceptions page 1 full at {$volume}");
    check(count($excPLast['result']['data']) === OperationLog::PAGE_SIZE && $excPLast['result']['has_more'] === false, "Exceptions last page exact at {$volume}");
    check($payables->exceptions($period, null, $exceptionsLastPage + 1)['data'] === [], "Exceptions beyond last page empty at {$volume}");
    check(count($excPSup['result']['data']) === $expectedSupExc
        && array_unique(array_column(array_column($excPSup['result']['data'], 'supplier'), 'id')) === [$suppliers[0]], "Exceptions supplier filter exact at {$volume}");

    if ($exceptionsBaseline === null) {
        $exceptionsBaseline = ['p1' => $excP1['queries'], 'last' => $excPLast['queries'], 'sup' => $excPSup['queries']];
    } else {
        check($excP1['queries'] === $exceptionsBaseline['p1'], "Exceptions page 1 query count constant at {$volume}: {$excP1['queries']} vs {$exceptionsBaseline['p1']}");
        check($excPLast['queries'] === $exceptionsBaseline['last'], "Exceptions last page query count constant at {$volume}: {$excPLast['queries']} vs {$exceptionsBaseline['last']}");
        check($excPSup['queries'] === $exceptionsBaseline['sup'], "Exceptions supplier query count constant at {$volume}: {$excPSup['queries']} vs {$exceptionsBaseline['sup']}");
    }

    if ($index === 0) {
        $allPendingIds = [];
        for ($page = 1; ; $page++) {
            $chunk = $payables->pending($period, [], $page);
            array_push($allPendingIds, ...array_column($chunk['data'], 'service_id'));
            if (! $chunk['has_more']) {
                break;
            }
        }
        check(count($allPendingIds) === $pendingTotal && count(array_unique($allPendingIds)) === $pendingTotal, "Pending full pagination loses or repeats no service at {$volume}");

        $allExceptionIds = [];
        for ($page = 1; ; $page++) {
            $chunk = $payables->exceptions($period, null, $page);
            array_push($allExceptionIds, ...array_column($chunk['data'], 'service_id'));
            if (! $chunk['has_more']) {
                break;
            }
        }
        check(count($allExceptionIds) === $exceptionsTotal && count(array_unique($allExceptionIds)) === $exceptionsTotal, "Exceptions full pagination loses or repeats no service at {$volume}");
    } else {
        $pendP2 = $payables->pending($period, [], 2);
        $pendPPrevLast = $payables->pending($period, [], $pendingLastPage - 1);
        check(array_intersect(array_column($pendP1['result']['data'], 'service_id'), array_column($pendP2['data'], 'service_id')) === []
            && array_intersect(array_column($pendPPrevLast['data'], 'service_id'), array_column($pendPLast['result']['data'], 'service_id')) === [],
            "Pending adjacent pages do not repeat at {$volume}");

        if ($exceptionsLastPage > 1) {
            $excP2 = $payables->exceptions($period, null, 2);
            $excPPrevLast = $payables->exceptions($period, null, $exceptionsLastPage - 1);
            check(array_intersect(array_column($excP1['result']['data'], 'service_id'), array_column($excP2['data'], 'service_id')) === []
                && array_intersect(array_column($excPPrevLast['data'], 'service_id'), array_column($excPLast['result']['data'], 'service_id')) === [],
                "Exceptions adjacent pages do not repeat at {$volume}");
        }
    }

    echo sprintf(
        "PayableServices::pending volume %d (%d pending): seed %d ms | p1 %d q, %d ms (sql %d ms), peak %.2f MB (+%.2f MB) | last(%d) %d q, %d ms (sql %d ms), peak %.2f MB (+%.2f MB) | supplier %d q, %d ms (sql %d ms), peak %.2f MB (+%.2f MB)\n",
        $volume, $pendingTotal, $seedMs,
        $pendP1['queries'], $pendP1['ms'], $pendP1['sql_ms'], $pendP1['peak_mb'], $pendP1['delta_mb'],
        $pendingLastPage, $pendPLast['queries'], $pendPLast['ms'], $pendPLast['sql_ms'], $pendPLast['peak_mb'], $pendPLast['delta_mb'],
        $pendPSup['queries'], $pendPSup['ms'], $pendPSup['sql_ms'], $pendPSup['peak_mb'], $pendPSup['delta_mb'],
    );
    echo sprintf(
        "PayableServices::exceptions volume %d (%d exceptions): p1 %d q, %d ms (sql %d ms), peak %.2f MB (+%.2f MB) | last(%d) %d q, %d ms (sql %d ms), peak %.2f MB (+%.2f MB) | supplier %d q, %d ms (sql %d ms), peak %.2f MB (+%.2f MB)\n",
        $volume, $exceptionsTotal,
        $excP1['queries'], $excP1['ms'], $excP1['sql_ms'], $excP1['peak_mb'], $excP1['delta_mb'],
        $exceptionsLastPage, $excPLast['queries'], $excPLast['ms'], $excPLast['sql_ms'], $excPLast['peak_mb'], $excPLast['delta_mb'],
        $excPSup['queries'], $excPSup['ms'], $excPSup['sql_ms'], $excPSup['peak_mb'], $excPSup['delta_mb'],
    );

    if ($volume === 5000) {
        $planSupplied = DB::select(<<<'SQL'
            EXPLAIN (ANALYZE, BUFFERS)
            (
                SELECT svc.id AS service_id, svc.service_type, m.supplier_id, cost.service_date AS cost_service_date
                FROM apollo_operations_services AS svc
                JOIN apollo_operations_mission_services AS ms ON ms.operator_id = svc.operator_id AND ms.service_id = svc.id
                JOIN apollo_operations_missions AS m ON m.operator_id = ms.operator_id AND m.id = ms.mission_id
                LEFT JOIN apollo_operations_regularizations AS regularization ON regularization.operator_id = svc.operator_id AND regularization.service_id = svc.id
                LEFT JOIN apollo_operations_services AS linked ON linked.operator_id = regularization.operator_id AND linked.id = regularization.linked_service_id
                JOIN apollo_operations_service_costs AS cost ON cost.operator_id = svc.operator_id AND cost.service_id = svc.id
                WHERE svc.operator_id = ? AND m.closed = false AND m.supplier_id IS NOT NULL
                  AND cost.operator_id = ? AND cost.service_date BETWEEN ? AND ?
                  AND NOT EXISTS (
                      SELECT 1 FROM apollo_operations_service_costs AS newer
                      WHERE newer.operator_id = cost.operator_id AND newer.service_id = cost.service_id AND newer.revision > cost.revision
                  )
            )
            UNION ALL
            (
                SELECT svc.id AS service_id, svc.service_type, m.supplier_id, NULL::date AS cost_service_date
                FROM apollo_operations_services AS svc
                JOIN apollo_operations_mission_services AS ms ON ms.operator_id = svc.operator_id AND ms.service_id = svc.id
                JOIN apollo_operations_missions AS m ON m.operator_id = ms.operator_id AND m.id = ms.mission_id
                LEFT JOIN apollo_operations_regularizations AS regularization ON regularization.operator_id = svc.operator_id AND regularization.service_id = svc.id
                LEFT JOIN apollo_operations_services AS linked ON linked.operator_id = regularization.operator_id AND linked.id = regularization.linked_service_id
                WHERE svc.operator_id = ? AND m.closed = false AND m.supplier_id IS NOT NULL
                  AND NOT EXISTS (
                      SELECT 1 FROM apollo_operations_service_costs AS cost
                      WHERE cost.operator_id = svc.operator_id AND cost.service_id = svc.id AND cost.service_date IS NOT NULL
                  )
            )
            SQL, [$operator, $operator, '2033-01-01', '2033-04-02', $operator]);
        echo "EXPLAIN supplierServicesInPeriod (5000+5000):\n".implode("\n", array_column($planSupplied, 'QUERY PLAN'))."\n";

        $planLines = DB::select(<<<'SQL'
            EXPLAIN (ANALYZE, BUFFERS)
            SELECT line.service_id, invoice.id AS invoice_id
            FROM apollo_finance_supplier_invoice_lines AS line
            JOIN apollo_finance_supplier_invoices AS invoice ON invoice.operator_id = line.operator_id AND invoice.id = line.invoice_id
            WHERE line.operator_id = ? AND apollo_finance_supplier_invoice_stands(invoice.operator_id, invoice.id)
              AND line.service_date BETWEEN ? AND ?
            ORDER BY line.service_date, line.service_id
            SQL, [$operator, '2033-01-01', '2033-04-02']);
        echo "EXPLAIN linesBetween (5000):\n".implode("\n", array_column($planLines, 'QUERY PLAN'))."\n";
    }
}
