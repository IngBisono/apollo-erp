<?php

declare(strict_types=1);

use Apollo\Platform\Observability\DiagnosticRetention;
use Apollo\Platform\Observability\DiagnosticWriter;
use Apollo\Platform\Observability\ObservationStore;
use Apollo\Platform\Observability\TraceContext;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Queue\Events\JobFailed;
use Illuminate\Queue\Events\JobProcessed;
use Illuminate\Queue\Events\JobProcessing;
use Illuminate\Queue\Events\JobTimedOut;
use Illuminate\Queue\Jobs\SyncJob;

$storage = getenv('APOLLO_OBSERVATION_STORAGE');
if (! is_string($storage) || ! is_dir($storage) || ! str_contains($storage, 'apollo-observation-timeouts-')) {
    throw new RuntimeException('Owned timeout event storage required.');
}
$app = require dirname(__DIR__, 2).'/apps/apollo/bootstrap.php';
$app->useStoragePath($storage);
$app->make(Kernel::class)->bootstrap();
set_exception_handler(function (Throwable $error): void {
    fwrite(STDERR, 'Queue timeout event fixture failed at line '.$error->getLine().PHP_EOL);
    exit(1);
});
$stream = fopen('php://memory', 'w+');
$trace = $app->make(TraceContext::class);
$app->instance(DiagnosticWriter::class, new DiagnosticWriter($stream, $trace, $app->make(DiagnosticRetention::class)));
$events = $app['events'];
$store = $app->make(ObservationStore::class);
function timeoutEnsure(bool $condition): void
{
    if (! $condition) {
        throw new RuntimeException('Queue timeout event assertion failed.');
    }
}
function totals(ObservationStore $store): array
{
    $requests = $errors = 0;
    foreach ($store->snapshot()['minutes'] as $routes) {
        $requests += $routes['queue']['requests'] ?? 0;
        $errors += $routes['queue']['errors'] ?? 0;
    }

    return [$requests, $errors];
}
function records($stream): array
{
    rewind($stream);
    $raw = trim(stream_get_contents($stream));

    return $raw === '' ? [] : array_map(fn ($line) => json_decode($line, true, flags: JSON_THROW_ON_ERROR), explode("\n", $raw));
}
// Exercise the real provider listeners and Laravel dispatcher on every OS.
// This does not certify PCNTL's deadline/signal; a daemon fixture does that.
$trace->start('api');
$expectedTrace = $trace->fields()['trace_id'];
$job = new SyncJob($app, json_encode(['apollo_trace' => $trace->envelope((string) config('app.key'))], JSON_THROW_ON_ERROR), 'sync', 'default');
$events->dispatch(new JobProcessing('sync', $job));
$events->dispatch(new JobTimedOut('sync', $job, 1));
timeoutEnsure(totals($store) === [1, 1]);
$retained = records($stream);
timeoutEnsure(count($retained) === 1 && $retained[0]['event'] === 'queue.attempt' &&
    $retained[0]['outcome'] === 'failed' && $retained[0]['trace_id'] === $expectedTrace && $retained[0]['entry_point'] === 'api');
$events->dispatch(new JobTimedOut('sync', $job, 1));
timeoutEnsure(totals($store) === [1, 1] && count(records($stream)) === 1);

$trace->start('api');
$terminal = new SyncJob($app, json_encode(['apollo_trace' => $trace->envelope((string) config('app.key'))], JSON_THROW_ON_ERROR), 'sync', 'default');
$events->dispatch(new JobProcessing('sync', $terminal));
$events->dispatch(new JobFailed('sync', $terminal, new RuntimeException('synthetic-private-timeout@example.invalid')));
$events->dispatch(new JobTimedOut('sync', $terminal, 1));
timeoutEnsure(totals($store) === [2, 2] && count(records($stream)) === 1);

$trace->start('api');
$successTrace = $trace->fields()['trace_id'];
timeoutEnsure($successTrace !== $expectedTrace);
$next = new SyncJob($app, json_encode(['apollo_trace' => $trace->envelope((string) config('app.key'))], JSON_THROW_ON_ERROR), 'sync', 'default');
$events->dispatch(new JobProcessing('sync', $next));
$events->dispatch(new JobProcessed('sync', $next));
timeoutEnsure(totals($store) === [3, 2] && $trace->fields()['trace_id'] === $successTrace && count(records($stream)) === 1);
fclose($stream);
echo 'Apollo queue timeout event integration verified'.PHP_EOL;
