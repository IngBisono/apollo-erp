<?php

declare(strict_types=1);

use Apollo\Platform\Console\CacheConfigurationCommand;
use Apollo\Platform\Runtime\RuntimeBootstrap;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Foundation\Console\ConfigCacheCommand;
use Symfony\Component\Console\Input\ArgvInput;

// Fixed managed operations; never accept arbitrary Artisan commands or flags.
if (PHP_SAPI !== 'cli' || ! in_array(array_slice($argv, 1), [['apollo:about'], ['config:cache'],
    ['apollo:observe'], ['apollo:observe', '--evaluate'], ['apollo:reservations:sync-operations']], true) ||
    getenv('APOLLO_RUNTIME_CONTEXT') === false) {
    fwrite(STDERR, "Deployment bootstrap unavailable.\n");
    exit(1);
}

try {
    $app = require __DIR__.'/bootstrap.php';
    if (! $app->bound(RuntimeBootstrap::class) ||
        ($argv[1] === 'config:cache' && $app->make(RuntimeBootstrap::class)->protectedCaches)) {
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
