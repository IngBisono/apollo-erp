<?php

declare(strict_types=1);

use Apollo\Platform\Observability\ObservationStore;
use Apollo\Testing\SyntheticDiagnosticJob;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;

$app = require __DIR__.'/fixture.php';
set_exception_handler(function (Throwable $error): void {
    // Test assertions must never relay a raw exception from the leakage oracle.
    fwrite(STDERR, 'Observation fixture failed at line '.$error->getLine().PHP_EOL);
    exit(1);
});
function ensure(bool $condition): void
{
    if (! $condition) {
        throw new RuntimeException('Observation fixture assertion failed.');
    }
}
$action = $argv[1] ?? '';
if ($action === 'seed') {
    DB::statement('CREATE TABLE apollo_observation_controls (completed boolean NOT NULL)');
    DB::statement('CREATE TABLE apollo_observation_failure_control (fail boolean NOT NULL)');
    DB::table('apollo_observation_failure_control')->insert(['fail' => true]);
    ensure(DB::table('jobs')->count() === 0 && DB::table('failed_jobs')->count() === 0);
    echo 'Observation fixtures ready'.PHP_EOL;
} elseif ($action === 'queued') {
    ensure(DB::table('jobs')->count() === 2);
    foreach (DB::table('jobs')->get() as $row) {
        ensure(! str_contains($row->payload, (string) getenv('APOLLO_DIAGNOSTIC_SENTINEL')));
        $payload = json_decode($row->payload, true, flags: JSON_THROW_ON_ERROR);
        $decrypted = Crypt::decrypt($payload['data']['command']);
        // This is an owned synthetic encrypted job from the fixture, not an
        // untrusted archive or external serialized payload.
        $job = unserialize($decrypted, ['allowed_classes' => [SyntheticDiagnosticJob::class]]);
        ensure($job instanceof SyntheticDiagnosticJob);
        if ($job->fail) {
            ensure($job->secret === getenv('APOLLO_DIAGNOSTIC_SENTINEL'));
        }
    }
    echo 'Encrypted queued fixtures verified'.PHP_EOL;
} elseif ($action === 'inspect') {
    ensure(DB::table('jobs')->count() === 0 && DB::table('failed_jobs')->count() === 1);
    ensure(DB::table('apollo_observation_controls')->count() === 1);
    $row = DB::table('failed_jobs')->first();
    $provider = $app->make('queue.failer');
    ensure($provider->find($row->uuid)->payload === $row->payload);
    ensure(! str_contains($row->exception.$row->payload, (string) getenv('APOLLO_DIAGNOSTIC_SENTINEL')));
    $diagnostic = json_decode($row->exception, true, flags: JSON_THROW_ON_ERROR);
    ensure($diagnostic['event'] === 'exception.reported' && $diagnostic['failure_category'] === 'database');
    ensure($diagnostic['schema_version'] === 2 && $diagnostic['entry_point'] === 'api');
    echo json_encode(['uuid' => $row->uuid, 'trace_id' => $diagnostic['trace_id']], JSON_THROW_ON_ERROR).PHP_EOL;
} elseif ($action === 'metrics') {
    echo json_encode($app->make(ObservationStore::class)->snapshot(), JSON_THROW_ON_ERROR).PHP_EOL;
} elseif ($action === 'controls') {
    echo json_encode(['completed' => DB::table('apollo_observation_controls')->count(),
        'queued'                  => DB::table('jobs')->count(), 'failed' => DB::table('failed_jobs')->count()], JSON_THROW_ON_ERROR).PHP_EOL;
} elseif (in_array($action, ['failstore', 'failsinks', 'future-metric', 'empty-metric'], true)) {
    // Only this fixture's ephemeral private storage is deliberately damaged.
    $directory = storage_path('app/private/observability');
    ensure(! file_exists($directory.'/red.fixture.json'));
    ensure(copy($directory.'/red.json', $directory.'/red.fixture.json'));
    if ($action === 'future-metric') {
        $state = $app->make(ObservationStore::class)->snapshot();
        $state['minutes'] = [(string) (intdiv(time(), 60) + 60) => reset($state['minutes'])];
        ensure(file_put_contents($directory.'/red.json', json_encode($state, JSON_THROW_ON_ERROR)) !== false);
        echo 'Future observation metric fixture ready'.PHP_EOL;
    } elseif ($action === 'empty-metric') {
        ensure(file_put_contents($directory.'/red.json', '') === 0);
        echo 'Empty observation metric fixture ready'.PHP_EOL;
    } else {
        ensure(file_put_contents($directory.'/red.json', '{"private_fixture":"private-caller-trace@example.invalid"}') !== false);
    }
    if ($action === 'failsinks') {
        ensure(! file_exists($directory.'/events.fixture.lock'));
        ensure(rename($directory.'/events.lock', $directory.'/events.fixture.lock'));
        ensure(mkdir($directory.'/events.lock', 0700));
    }
    if (! in_array($action, ['future-metric', 'empty-metric'], true)) {
        Queue::push(new SyntheticDiagnosticJob('synthetic-safe-storage-failure', false));
        echo 'Failed observation storage fixture queued'.PHP_EOL;
    }
} elseif ($action === 'empty-metric-intact') {
    ensure(file_get_contents(storage_path('app/private/observability/red.json')) === '');
    echo 'Empty observation metric remained intact'.PHP_EOL;
} elseif (in_array($action, ['failstore-recover', 'failsinks-recover'], true)) {
    $directory = storage_path('app/private/observability');
    if ($action === 'failsinks-recover') {
        ensure(rmdir($directory.'/events.lock'));
        ensure(rename($directory.'/events.fixture.lock', $directory.'/events.lock'));
    }
    ensure(copy($directory.'/red.fixture.json', $directory.'/red.json'));
    ensure(unlink($directory.'/red.fixture.json'));
    echo 'Observation storage fixture restored'.PHP_EOL;
} elseif ($action === 'restore-http') {
    // Repair the synthetic dependency, not RED counters or alert state.
    ensure(DB::table('apollo_observation_failure_control')->where('fail', true)->update(['fail' => false]) === 1);
    echo 'HTTP dependency fixture restored'.PHP_EOL;
} elseif ($action === 'tamper') {
    Queue::push(new SyntheticDiagnosticJob('synthetic-safe-tamper', false));
    $row = DB::table('jobs')->first();
    $payload = json_decode($row->payload, true, flags: JSON_THROW_ON_ERROR);
    $payload['apollo_trace']['trace_id'] = 'private-caller-trace@example.invalid';
    $payload['apollo_trace']['signature'] = 'untrusted';
    DB::table('jobs')->where('id', $row->id)->update(['payload' => json_encode($payload, JSON_THROW_ON_ERROR)]);
    echo 'Tampered context fixture queued'.PHP_EOL;
} else {
    throw new RuntimeException('Unsupported observation fixture action.');
}
