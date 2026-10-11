<?php

declare(strict_types=1);

use Apollo\Platform\Observability\ObservationStore;
use Apollo\Platform\Observability\TraceContext;
use Apollo\Testing\SyntheticTimeoutJob;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;

$app = require __DIR__.'/fixture.php';
set_exception_handler(function (Throwable $error): void {
    fwrite(STDERR, 'Queue timeout worker fixture failed at line '.$error->getLine().PHP_EOL);
    exit(1);
});
function workerEnsure(bool $condition): void
{
    if (! $condition) {
        throw new RuntimeException('Queue timeout worker assertion failed.');
    }
}
function encryptedTimeout(string $raw): array
{
    workerEnsure(! str_contains($raw, (string) getenv('APOLLO_DIAGNOSTIC_SENTINEL')));
    $payload = json_decode($raw, true, flags: JSON_THROW_ON_ERROR);
    // Only a newly generated, owned fixture is deserialized, with one class.
    $job = unserialize(Crypt::decrypt($payload['data']['command']), ['allowed_classes' => [SyntheticTimeoutJob::class]]);
    workerEnsure($job instanceof SyntheticTimeoutJob && $job->secret === getenv('APOLLO_DIAGNOSTIC_SENTINEL'));

    return $payload;
}
$action = $argv[1] ?? '';
if ($action === 'seed') {
    DB::statement('CREATE TABLE apollo_timeout_controls (control varchar(20) NOT NULL, attempt integer NOT NULL)');
    workerEnsure(DB::table('jobs')->count() === 0 && DB::table('failed_jobs')->count() === 0);
}
if (in_array($action, ['seed', 'terminal', 'next'], true)) {
    $app->make(TraceContext::class)->start('api');
    $control = $action === 'seed' ? 'retryable' : $action;
    Queue::pushOn('deadline', new SyntheticTimeoutJob((string) getenv('APOLLO_DIAGNOSTIC_SENTINEL'), $control, $action === 'terminal' ? 1 : 2, $action !== 'next'));
    $row = DB::table('jobs')->first();
    $payload = encryptedTimeout($row->payload);
    echo json_encode(['trace_id' => $payload['apollo_trace']['trace_id'], 'hash' => hash('sha256', $row->payload)], JSON_THROW_ON_ERROR).PHP_EOL;
} elseif ($action === 'retryable') {
    workerEnsure(DB::table('jobs')->count() === 1 && DB::table('failed_jobs')->count() === 0 && DB::table('apollo_timeout_controls')->count() === 0);
    $row = DB::table('jobs')->first();
    workerEnsure($row->attempts === 1 && $row->reserved_at !== null);
    encryptedTimeout($row->payload);
    echo json_encode(['hash' => hash('sha256', $row->payload)], JSON_THROW_ON_ERROR).PHP_EOL;
} elseif ($action === 'release-fixture') {
    // Age only this owned synthetic reservation; do not wait out retry_after
    // or mutate payloads, attempt counts, telemetry or real operational jobs.
    workerEnsure(DB::table('jobs')->where('attempts', 1)->update(['reserved_at' => time() - (int) config('queue.connections.database.retry_after') - 1]) === 1);
    echo 'Owned deadline reservation aged'.PHP_EOL;
} elseif ($action === 'after-retry') {
    workerEnsure(DB::table('jobs')->count() === 0 && DB::table('failed_jobs')->count() === 0);
    workerEnsure(DB::table('apollo_timeout_controls')->where('control', 'retryable')->where('attempt', 2)->count() === 1);
    echo 'Deadline retry completed'.PHP_EOL;
} elseif ($action === 'after-terminal') {
    workerEnsure(DB::table('jobs')->count() === 0 && DB::table('failed_jobs')->count() === 1);
    $row = DB::table('failed_jobs')->first();
    $payload = encryptedTimeout($row->payload);
    workerEnsure(! str_contains($row->exception, (string) getenv('APOLLO_DIAGNOSTIC_SENTINEL')));
    $diagnostic = json_decode($row->exception, true, flags: JSON_THROW_ON_ERROR);
    workerEnsure($diagnostic['event'] === 'exception.reported' && $diagnostic['failure_category'] === 'runtime' &&
        $diagnostic['trace_id'] === $payload['apollo_trace']['trace_id']);
    echo 'Terminal deadline retained safely'.PHP_EOL;
} elseif ($action === 'after-next') {
    workerEnsure(DB::table('jobs')->count() === 0 && DB::table('failed_jobs')->count() === 1);
    workerEnsure(DB::table('apollo_timeout_controls')->where('control', 'next')->where('attempt', 1)->count() === 1);
    echo 'Following deadline job completed'.PHP_EOL;
} elseif ($action === 'metrics') {
    echo json_encode($app->make(ObservationStore::class)->snapshot(), JSON_THROW_ON_ERROR).PHP_EOL;
} else {
    throw new RuntimeException('Unsupported timeout worker action.');
}
