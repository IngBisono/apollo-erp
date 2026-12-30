<?php

declare(strict_types=1);

// Volume benchmark for Operations ServiceCosts::list over 92 days (with equal out-of-period history and ANALYZE).
// By default runs 500 and 1,000 services (~3s); set APOLLO_SUPPLIER_VOLUME_FULL=1 to run 1,000, 5,000, 10,000 and 20,000
// within PHP's default 128 MB memory limit. Loaded by tests/operations/integration.php.

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Operations\Application\Operations;
use Apollo\Operations\Application\ServiceCosts;
use Apollo\Operations\Domain\ServiceCost;
use Apollo\Parties\Application\PartnerDirectory;
use Apollo\Parties\Application\PartyStore;
use Apollo\Parties\Domain\PartnerDetails;
use Apollo\Parties\Domain\PartyKind;
use Apollo\Parties\Domain\PartyProfile;
use Illuminate\Contracts\Console\Kernel;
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
        throw new RuntimeException('Operations volume worker failed with exit code '.$process->getExitCode());
    }

    return;
}

require dirname(__DIR__).'/identity/support.php';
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

$actorUserId = (int) User::withoutEvents(static fn () => User::query()->forceCreate([
    'name'     => 'Ops Volume Actor', 'email' => Str::uuid().'@example.invalid',
    'password' => Hash::make(Str::random(32)), 'is_active' => true,
])->getKey());
$operator = 'operator-ops-volume';
$membershipId = 'c518f09e-fe26-4bd0-90a9-be1262486315';

$app->instance(OperatorAccess::class, new class($actorUserId, $membershipId, $operator) implements OperatorAccess
{
    public function __construct(private int $userId, private string $membershipId, private string $operator) {}

    public function authorizeAny(array $capabilities): AuthorizedActor
    {
        return new AuthorizedActor($this->userId, $this->membershipId, $this->operator, null, ['operations.view', 'operations.costs']);
    }
});

$costs = $app->make(ServiceCosts::class);
$partners = $app->make(PartnerDirectory::class);
$partyStore = $app->make(PartyStore::class);

$zoneId = (string) Str::uuid();
$airportId = (string) Str::uuid();
$lodgingId = (string) Str::uuid();
$excursionId = (string) Str::uuid();
$shiftId = (string) Str::uuid();

DB::table('apollo_catalog_zones')->insert([
    'operator_id' => $operator, 'id' => $zoneId, 'name' => 'Zona Volumen Ops', 'code' => 'VOL-OPS', 'active' => true, 'revision' => 1,
]);
DB::table('apollo_catalog_places')->insert([
    ['operator_id' => $operator, 'id' => $airportId, 'name' => 'Aeropuerto Volumen', 'type' => 'airport', 'aliases' => '[]', 'active' => true, 'revision' => 1],
    ['operator_id' => $operator, 'id' => $lodgingId, 'name' => 'Hotel Volumen', 'type' => 'lodging', 'aliases' => '[]', 'active' => true, 'revision' => 1],
]);
DB::table('apollo_catalog_place_zones')->insert([
    'operator_id' => $operator, 'place_id' => $lodgingId, 'zone_id' => $zoneId, 'starts_on' => '2033-01-01', 'ends_on' => '2033-05-01',
]);

$suppliers = [];
foreach (range(1, 5) as $index) {
    $partner = $partners->create(PartyKind::Supplier, null, new PartnerDetails('Proveedor Ops Volumen '.$index, null, null, null), $actorUserId);
    $supplierId = (string) Str::uuid();
    $partyStore->save($operator, new PartyProfile(PartyKind::Supplier, $supplierId, $partner->id, null, true, 1, null, ['excursion', 'transport']));
    $suppliers[] = $supplierId;
}
$suppliersSql = '{'.implode(',', $suppliers).'}';

$seedBatch = static function (int $fromN, int $toN, string $startDate = '2033-01-01', string $tag = '0', int $codeBase = 800000) use ($operator, $airportId, $lodgingId, $excursionId, $shiftId, $suppliersSql, $actorUserId, $membershipId): void {
    DB::transaction(static function () use ($fromN, $toN, $startDate, $tag, $codeBase, $operator, $airportId, $lodgingId, $excursionId, $shiftId, $suppliersSql, $actorUserId, $membershipId): void {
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
                'Titular Ops Volumen ' || n,
                '809-555-0100',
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
                'Excursión Ops Volumen',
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
            SQL, [$operator, $tag, $tag, $actorUserId, $membershipId, $fromN, $toN]);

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
                    WHEN n % 20 = 0 THEN 'none'
                    WHEN n % 20 = 1 THEN 'rule_pending'
                    WHEN n % 20 = 2 THEN 'ambiguous'
                    ELSE 'agreed'
                END,
                (?::uuid[])[1 + (n % 5)],
                ?::date + (n % 92),
                jsonb_build_object('date', (?::date + (n % 92))::text, 'kind', 'arrival', 'mode', 'private', 'adults', 2, 'children', 1, 'infants', 0),
                CASE WHEN n % 20 IN (0, 2) THEN NULL ELSE ('50000000-0000-4000-8000-' || lpad(to_hex(1 + (n % 5)), 12, '0'))::uuid END,
                CASE WHEN n % 20 IN (0, 2) THEN NULL ELSE 1 END,
                CASE WHEN n % 20 IN (0, 2) THEN NULL ELSE 'DOP' END,
                CASE WHEN n % 20 IN (0, 1, 2) THEN NULL ELSE (100 + (n % 50))::numeric(16,2) END,
                CASE WHEN n % 20 IN (0, 1, 2) THEN '[]'::jsonb ELSE '[{"subtotal":"100.00"}]'::jsonb END,
                CASE WHEN n % 20 = 2 THEN '[{"rate_id":"1"},{"rate_id":"2"}]'::jsonb ELSE '[]'::jsonb END,
                now()
            FROM generate_series(?::int, ?::int) AS gs(n)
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

$from = '2033-01-01';
$to = '2033-04-02';
$baselineQueries = null;
$seededUntil = 0;

foreach ($volumes as $index => $volume) {
    $seedStart = hrtime(true);
    $seedBatch($seededUntil + 1, $volume, '2033-01-01', '0', 800000);
    $seedBatch($seededUntil + 1, $volume, '2032-01-01', '9', 100000);
    DB::statement('ANALYZE apollo_reservations, apollo_reservation_routes, apollo_reservation_excursions, apollo_operations_services, apollo_operations_missions, apollo_operations_mission_services, apollo_operations_mission_stops, apollo_operations_mission_events, apollo_operations_service_costs');
    $seedMs = (int) ((hrtime(true) - $seedStart) / 1e6);
    $seededUntil = $volume;

    if ($index === 0) {
        $costs->list($from, $to, null, ServiceCost::OWED, 1);
    }

    $lastPage = intdiv($volume, Operations::PAGE_SIZE);
    $p1 = $measure(fn (): array => $costs->list($from, $to, null, ServiceCost::OWED, 1));
    $pLast = $measure(fn (): array => $costs->list($from, $to, null, ServiceCost::OWED, $lastPage));
    $pSup = $measure(fn (): array => $costs->list($from, $to, $suppliers[0], ServiceCost::OWED, 1));

    check(count($p1['result']['data']) === Operations::PAGE_SIZE && $p1['result']['has_more'] === true, "ServiceCosts page 1 full at {$volume}");
    check(count($pLast['result']['data']) === Operations::PAGE_SIZE && $pLast['result']['has_more'] === false, "ServiceCosts last page exact at {$volume}");
    check($costs->list($from, $to, null, ServiceCost::OWED, $lastPage + 1)['data'] === [], "ServiceCosts beyond last page empty at {$volume}");
    check(count($pSup['result']['data']) === Operations::PAGE_SIZE && array_unique(array_column($pSup['result']['data'], 'supplier_id')) === [$suppliers[0]], "ServiceCosts supplier filter exact at {$volume}");

    if ($baselineQueries === null) {
        $baselineQueries = ['p1' => $p1['queries'], 'last' => $pLast['queries'], 'sup' => $pSup['queries']];
    } else {
        check($p1['queries'] === $baselineQueries['p1'], "ServiceCosts page 1 query count constant at {$volume}: {$p1['queries']} vs {$baselineQueries['p1']}");
        check($pLast['queries'] === $baselineQueries['last'], "ServiceCosts last page query count constant at {$volume}: {$pLast['queries']} vs {$baselineQueries['last']}");
        check($pSup['queries'] === $baselineQueries['sup'], "ServiceCosts supplier query count constant at {$volume}: {$pSup['queries']} vs {$baselineQueries['sup']}");
    }
    check($p1['delta_mb'] < 10.0 && $pLast['delta_mb'] < 10.0 && $pSup['delta_mb'] < 10.0, "ServiceCosts memory bounded at {$volume}");

    if ($index === 0) {
        $allIds = [];
        $dates = [];
        for ($page = 1; ; $page++) {
            $chunk = $costs->list($from, $to, null, ServiceCost::OWED, $page);
            foreach ($chunk['data'] as $row) {
                $allIds[] = $row['service_id'];
                $dates[] = $row['service_date'];
            }
            if (! $chunk['has_more']) {
                break;
            }
        }
        $sortedDates = $dates;
        sort($sortedDates);
        check(count($allIds) === $volume && count(array_unique($allIds)) === $volume && $dates === $sortedDates, "ServiceCosts full pagination loses or repeats no service at {$volume}");

        $supIds = [];
        for ($page = 1; ; $page++) {
            $chunk = $costs->list($from, $to, $suppliers[0], ServiceCost::OWED, $page);
            array_push($supIds, ...array_column($chunk['data'], 'service_id'));
            if (! $chunk['has_more']) {
                break;
            }
        }
        $expectedSup = intdiv($volume, 5);
        check(count($supIds) === $expectedSup && count(array_unique($supIds)) === $expectedSup, "ServiceCosts supplier pagination loses or repeats no service at {$volume}");
    } else {
        $p2 = $costs->list($from, $to, null, ServiceCost::OWED, 2);
        $pPrevLast = $costs->list($from, $to, null, ServiceCost::OWED, $lastPage - 1);
        check(array_intersect(array_column($p1['result']['data'], 'service_id'), array_column($p2['data'], 'service_id')) === []
            && array_intersect(array_column($pPrevLast['data'], 'service_id'), array_column($pLast['result']['data'], 'service_id')) === [],
            "ServiceCosts adjacent pages do not repeat at {$volume}");
    }

    echo sprintf(
        "ServiceCosts volume %d (history %d): seed %d ms | p1 %d q, %d ms (sql %d ms), peak %.2f MB (+%.2f MB) | last(%d) %d q, %d ms (sql %d ms), peak %.2f MB (+%.2f MB) | supplier %d q, %d ms (sql %d ms), peak %.2f MB (+%.2f MB)\n",
        $volume, $volume, $seedMs,
        $p1['queries'], $p1['ms'], $p1['sql_ms'], $p1['peak_mb'], $p1['delta_mb'],
        $lastPage, $pLast['queries'], $pLast['ms'], $pLast['sql_ms'], $pLast['peak_mb'], $pLast['delta_mb'],
        $pSup['queries'], $pSup['ms'], $pSup['sql_ms'], $pSup['peak_mb'], $pSup['delta_mb'],
    );

    if ($volume === 5000) {
        $planSupplied = DB::select(<<<'SQL'
            EXPLAIN (ANALYZE, BUFFERS)
            SELECT svc.id AS service_id, svc.service_type, m.supplier_id, cost.status AS cost_status, cost.service_date AS cost_service_date
            FROM apollo_operations_services AS svc
            JOIN apollo_operations_mission_services AS ms ON ms.operator_id = svc.operator_id AND ms.service_id = svc.id
            JOIN apollo_operations_missions AS m ON m.operator_id = ms.operator_id AND m.id = ms.mission_id
            LEFT JOIN apollo_operations_regularizations AS regularization ON regularization.operator_id = svc.operator_id AND regularization.service_id = svc.id
            LEFT JOIN apollo_operations_services AS linked ON linked.operator_id = regularization.operator_id AND linked.id = regularization.linked_service_id
            JOIN apollo_operations_service_costs AS cost ON cost.operator_id = svc.operator_id AND cost.service_id = svc.id
            WHERE svc.operator_id = ? AND m.closed = false AND m.supplier_id IS NOT NULL
              AND cost.operator_id = ? AND cost.service_date BETWEEN ? AND ?
              AND cost.status IN ('agreed', 'rule_pending', 'ambiguous', 'none')
              AND NOT EXISTS (
                  SELECT 1 FROM apollo_operations_service_costs AS newer
                  WHERE newer.operator_id = cost.operator_id AND newer.service_id = cost.service_id AND newer.revision > cost.revision
              )
            ORDER BY cost.service_date, cost.service_id
            LIMIT 51
            SQL, [$operator, $operator, $from, $to]);
        echo "EXPLAIN ServiceCosts datedServiceCosts (5000+5000):\n".implode("\n", array_column($planSupplied, 'QUERY PLAN'))."\n";
    }
}
