<?php

declare(strict_types=1);

use Apollo\Platform\Console\CacheConfigurationCommand;
use Apollo\Platform\Runtime\RuntimeBootstrap;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Foundation\Console\ConfigCacheCommand;
use Symfony\Component\Console\Input\ArgvInput;

// Managed CLI entry point only. No HTTP/worker/deployment activation is implied.
if (PHP_SAPI !== 'cli' || count($argv) !== 2 || ! in_array($argv[1], ['apollo:about', 'config:cache'], true) ||
    getenv('APOLLO_RUNTIME_CONTEXT') === false) {
    fwrite(STDERR, "Deployment bootstrap unavailable.\n");
    exit(1);
}

try {
    $app = require __DIR__.'/bootstrap.php';
    if (! $app->bound(RuntimeBootstrap::class)) {
        throw new RuntimeException;
    }
    $app->make(Kernel::class)->bootstrap();
    $app->singleton(ConfigCacheCommand::class, CacheConfigurationCommand::class);
    exit($app->handleCommand(new ArgvInput));
} catch (Throwable) {
    // Do not expose raw Dotenv/PHP/connection errors before framework guards exist.
    fwrite(STDERR, "Deployment bootstrap unavailable.\n");
    exit(1);
}
