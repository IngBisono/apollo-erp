<?php

declare(strict_types=1);

use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;

$app = require dirname(__DIR__, 2).'/apps/apollo/bootstrap.php';
$storage = getenv('APOLLO_OBSERVATION_STORAGE');
if (! is_string($storage) || ! is_dir($storage) || ! str_contains($storage, 'apollo-observation-')) {
    throw new RuntimeException('Owned observation storage required.');
}
$app->useStoragePath($storage);
require __DIR__.'/SyntheticDiagnosticJob.php';
require __DIR__.'/SyntheticTimeoutJob.php';
$app->make(Kernel::class)->bootstrap();
if (! $app->environment('testing') || ! str_starts_with((string) getenv('APOLLO_TEST_CONTAINER'), 'apollo-observation-') ||
    DB::getDriverName() !== 'pgsql' || DB::getDatabaseName() !== 'apollo_observation_test') {
    throw new RuntimeException('Owned disposable observation database required.');
}

return $app;
