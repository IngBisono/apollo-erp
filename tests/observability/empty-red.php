<?php

declare(strict_types=1);

use Apollo\Platform\Observability\ObservationStore;

$loader = require dirname(__DIR__, 2).'/apps/core/vendor/autoload.php';
$loader->addPsr4('Apollo\\Platform\\', dirname(__DIR__, 2).'/modules/Apollo/Platform/src');

function emptyRedCheck(bool $condition): void
{
    if (! $condition) {
        throw new RuntimeException('Empty RED corruption control failed.');
    }
}

$directory = sys_get_temp_dir().'/apollo-empty-red-'.bin2hex(random_bytes(12));
emptyRedCheck(mkdir($directory, 0700));
try {
    $store = new ObservationStore($directory);
    emptyRedCheck(! file_exists($directory.'/red.json'));
    $fresh = $store->observe(false);
    emptyRedCheck($fresh['metrics']['minutes'] === [] && ! $fresh['metrics']['alert_active']);
    for ($sample = 0; $sample < 20; $sample++) {
        emptyRedCheck($store->record('queue', 500, 10));
    }
    $incident = $store->observe(true);
    emptyRedCheck($incident['transition']['state'] === 'incident' && $incident['metrics']['alert_active']);
    emptyRedCheck(file_put_contents($directory.'/red.json', '') === 0);
    emptyRedCheck(! $store->record('queue', 200, 10));
    foreach ([fn () => $store->snapshot(), fn () => $store->observe(false), fn () => $store->observe(true)] as $read) {
        $rejected = false;
        try {
            $read();
        } catch (RuntimeException $error) {
            $rejected = $error->getMessage() === 'Observation storage unavailable.';
        }
        emptyRedCheck($rejected && file_get_contents($directory.'/red.json') === '');
    }
} finally {
    // Only these files in this test's exclusively created directory are removed.
    foreach (['red.json', 'red.lock'] as $name) {
        if (is_file($directory.'/'.$name)) {
            unlink($directory.'/'.$name);
        }
    }
    rmdir($directory);
}

echo "Apollo empty RED corruption rejected\n";
