<?php

declare(strict_types=1);

use Apollo\Catalog\Application\Catalog;
use Apollo\Catalog\Application\CatalogCommand;
use Apollo\Catalog\Application\CatalogStore;
use Apollo\Catalog\Domain\CatalogConflict;
use Apollo\Catalog\Domain\CatalogResource;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Symfony\Component\Process\Process;

require dirname(__DIR__).'/identity/support.php';
$app = require $root.'/apps/apollo/bootstrap.php';
$app->make(Kernel::class)->bootstrap();
set_exception_handler(function (Throwable $error): void {
    fwrite(STDERR, 'Catalog fixture: '.$error::class.' at '.basename($error->getFile()).':'.$error->getLine().PHP_EOL);
    exit(1);
});
check(str_starts_with((string) getenv('APOLLO_TEST_CONTAINER'), 'apollo-session-') &&
    DB::getDriverName() === 'pgsql' && DB::getDatabaseName() === 'apollo_session_test', 'Disposable PostgreSQL required');

$actor = new class implements OperatorAccess
{
    public function authorizeAny(array $capabilities): AuthorizedActor
    {
        return new AuthorizedActor(12, 'a00ab997-5ae8-45b2-9f3b-435992d21848', 'operator-a', null);
    }
};
$catalog = new Catalog($actor, $app->make(CatalogStore::class), $app->make(ActorNames::class));

if (($argv[1] ?? '') === 'contender') {
    $input = json_decode(file_get_contents('php://stdin'), true, flags: JSON_THROW_ON_ERROR);
    DB::select("SELECT set_config('application_name', ?, false)", [$input['connection']]);
    DB::statement("SET lock_timeout = '35s'");
    try {
        $result = $catalog->apply(new CatalogCommand(CatalogResource::Zone, $input['id'], $input['operation'],
            $input['revision'], $input['details']));
        echo json_encode($result, JSON_THROW_ON_ERROR);
    } catch (CatalogConflict) {
        echo '{"conflict":true}';
    }
    exit;
}

function rejectsSql(callable $query, string $state): void
{
    try {
        $query();
        check(false, 'Expected PostgreSQL to reject the query');
    } catch (QueryException $error) {
        check($error->getCode() === $state, 'Unexpected SQLSTATE: '.$error->getCode());
    }
}

function race(Catalog $catalog, CatalogCommand $winner, CatalogCommand $contender): array
{
    $connection = 'catalog-fixture-'.Str::uuid();
    $process = new Process([PHP_BINARY, __FILE__, 'contender'], input: json_encode([
        'connection' => $connection, 'id' => $contender->id, 'operation' => $contender->operationId,
        'revision'   => $contender->expectedRevision, 'details' => $contender->details,
    ], JSON_THROW_ON_ERROR), timeout: 45);
    try {
        DB::transaction(function () use ($catalog, $winner, $process, $connection): void {
            $catalog->apply($winner);
            $process->start();
            $deadline = microtime(true) + 25;
            do {
                DB::select('SELECT pg_stat_clear_snapshot()');
                $session = DB::selectOne('SELECT wait_event FROM pg_stat_activity WHERE application_name = ?', [$connection]);
                if ($session?->wait_event === 'advisory') {
                    return;
                }
                usleep(50000);
            } while ($process->isRunning() && microtime(true) < $deadline);
            check(false, 'The independent PostgreSQL writer must actually wait on the advisory transaction lock');
        });
        $process->wait();
        check($process->isSuccessful() && $process->getErrorOutput() === '', 'Concurrent writer failed');

        return json_decode($process->getOutput(), true, flags: JSON_THROW_ON_ERROR);
    } finally {
        if ($process->isRunning()) {
            $process->stop();
        }
    }
}

$zone = (string) Str::uuid();
$details = ['name' => 'Zôna   concurrente', 'code' => 'RACE-ONE', 'active' => true];
$create = new CatalogCommand(CatalogResource::Zone, $zone, $zone, 0, $details);
$first = race($catalog, $create, $create);
check($first['id'] === $zone && $first['revision'] === 1, 'Concurrent retries return the first commit');
check(DB::table('apollo_catalog_changes')->where('operation_id', $zone)->count() === 1, 'Retry does not create another audit row');
$revise = new CatalogCommand(CatalogResource::Zone, $zone, (string) Str::uuid(), 1, array_replace($details, ['active' => false]));
$stale = new CatalogCommand(CatalogResource::Zone, $zone, (string) Str::uuid(), 1, array_replace($details, ['name' => 'Lost update']));
check(race($catalog, $revise, $stale) === ['conflict' => true], 'A competing writer loses on the revised record');
check($catalog->find(CatalogResource::Zone, $zone)['active'] === false, 'The first revision persisted');

$zones = DB::table('apollo_catalog_zones');
$plays = DB::table('apollo_catalog_places');
$intervals = DB::table('apollo_catalog_place_zones');
$other = (string) Str::uuid();
$zones->insert(['operator_id' => 'operator-b', 'id' => $other, 'revision' => 1, ...$details]);
$zones->insert(['operator_id' => 'operator-a', 'id' => $other, 'revision' => 1, ...array_replace($details, [
    'name' => 'Independent zone', 'code' => 'RACE-OTHER',
])]);
rejectsSql(fn () => $zones->insert(['operator_id' => 'operator-a', 'id' => (string) Str::uuid(), 'revision' => 1,
    ...array_replace($details, ['name' => 'zona concurrente', 'code' => 'RACE-DUP'])]), '23505');
rejectsSql(fn () => $zones->where('operator_id', 'operator-a')->where('id', $zone)->update(['revision' => 0]), '23514');
$place = (string) Str::uuid();
$hub = (string) Str::uuid();
$placeDefaults = ['operator_id' => 'operator-a', 'name' => 'Independent place', 'active' => true, 'aliases' => '[]', 'revision' => 1];
$plays->insert([...$placeDefaults, 'id' => $place, 'type' => 'lodging']);
$plays->insert([...$placeDefaults, 'id' => $hub, 'type' => 'seaport']);
rejectsSql(fn () => $plays->where('id', $hub)->update(['iata_code' => 'ZZZ']), '23514');
$interval = ['operator_id' => 'operator-a', 'place_id' => $place, 'zone_id' => $zone, 'starts_on' => '2010-01-01', 'ends_on' => '2010-12-31'];
$intervals->insert($interval);
rejectsSql(fn () => $intervals->insert(array_replace($interval, ['zone_id' => $other, 'starts_on' => '2010-06-01'])), '23P01');
rejectsSql(fn () => $intervals->insert(array_replace($interval, ['place_id' => $hub])), '23503');
rejectsSql(fn () => $intervals->insert(array_replace($interval, ['operator_id' => 'operator-b', 'zone_id' => $other])), '23503');
rejectsSql(fn () => $intervals->insert(array_replace($interval, ['starts_on' => '2010-12-31'])), '23514');
$intervals->insert(array_replace($interval, ['zone_id' => $other, 'starts_on' => '2010-12-31', 'ends_on' => null]));
rejectsSql(fn () => DB::table('apollo_catalog_changes')->where('operation_id', $zone)->update(['actor_user_id' => 99]), '23514');
rejectsSql(fn () => DB::table('apollo_catalog_changes')->where('operation_id', $zone)->delete(), '23514');

$rollback = (string) Str::uuid();
DB::statement('ALTER TABLE apollo_catalog_changes ADD CONSTRAINT catalog_fixture_no_operation CHECK (operation_id <> '.DB::getPdo()->quote($rollback).')');
try {
    rejectsSql(fn () => $catalog->apply(new CatalogCommand(CatalogResource::Zone, $other, $rollback, 1,
        ['name' => 'Rolled back', 'code' => 'RACE-ROLLBACK', 'active' => false])), '23514');
    check($catalog->find(CatalogResource::Zone, $other)['revision'] === 1, 'Audit failure rolls back the record revision');
} finally {
    DB::statement('ALTER TABLE apollo_catalog_changes DROP CONSTRAINT catalog_fixture_no_operation');
}
echo "Apollo catalog PostgreSQL restrictions and concurrency verified\n";
