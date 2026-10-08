<?php

declare(strict_types=1);

use Apollo\Testing\SyntheticDiagnosticJob;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;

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
    echo json_encode(['uuid' => $row->uuid], JSON_THROW_ON_ERROR).PHP_EOL;
} else {
    throw new RuntimeException('Unsupported observation fixture action.');
}
