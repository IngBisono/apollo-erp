<?php

declare(strict_types=1);

use Apollo\Platform\Runtime\RuntimeBootstrap;

if ($argv[1] === 'calibrate') {
    // Prove the runtime account can read and execute the synthetic decoy.
    require $argv[2].'/cache/config.php';
    exit;
}

try {
    $app = require dirname(__DIR__, 2).'/apps/apollo/bootstrap.php';
    if (! $app->bound(RuntimeBootstrap::class) || ! $app->make(RuntimeBootstrap::class)->protectedCaches) {
        throw new LogicException('Projected runtime was not attached.');
    }
} catch (RuntimeException $error) {
    if ($error->getMessage() !== 'Deployment bootstrap unavailable.') {
        throw $error;
    }
    fwrite(STDERR, "Protected executable cache rejected.\n");
    exit(7);
}

echo json_encode([
    $app->getCachedConfigPath(),
    $app->getCachedPackagesPath(),
    $app->getCachedServicesPath(),
    $app->getCachedRoutesPath(),
    $app->getCachedEventsPath(),
], JSON_THROW_ON_ERROR), PHP_EOL;
