<?php

declare(strict_types=1);

use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;

$app = require dirname(__DIR__, 2).'/apps/apollo/bootstrap.php';
require __DIR__.'/SyntheticDiagnosticJob.php';
$app->make(Kernel::class)->bootstrap();
if (! $app->environment('testing') || ! str_starts_with((string) getenv('APOLLO_TEST_CONTAINER'), 'apollo-observation-') ||
    DB::getDriverName() !== 'pgsql' || DB::getDatabaseName() !== 'apollo_observation_test') {
    throw new RuntimeException('Owned disposable observation database required.');
}

return $app;
