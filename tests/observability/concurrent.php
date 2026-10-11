<?php

declare(strict_types=1);

use Apollo\Platform\Observability\ObservationStore;

$loader = require dirname(__DIR__, 2).'/apps/core/vendor/autoload.php';
$loader->addPsr4('Apollo\\Platform\\', dirname(__DIR__, 2).'/modules/Apollo/Platform/src');
$directory = (string) getenv('APOLLO_OBSERVATION_STORAGE').'/app/private/observability-concurrent';
if (! str_contains($directory, 'apollo-observation-')) {
    exit(1);
}
$store = new ObservationStore($directory);
for ($i = 0; $i < 100; $i++) {
    $recorded = false;
    for ($attempt = 0; $attempt < 100 && ! $recorded; $attempt++) {
        $recorded = $store->record('queue', 200, 1);
        if (! $recorded) {
            usleep(1000);
        }
    }
    if (! $recorded) {
        exit(1);
    }
}
echo "Concurrent telemetry writer verified\n";
