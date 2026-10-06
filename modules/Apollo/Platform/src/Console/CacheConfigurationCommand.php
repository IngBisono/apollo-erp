<?php

declare(strict_types=1);

namespace Apollo\Platform\Console;

use Illuminate\Contracts\Console\Kernel;
use Illuminate\Foundation\Console\ConfigCacheCommand;

final class CacheConfigurationCommand extends ConfigCacheCommand
{
    /** @return array<string, mixed> */
    protected function getFreshConfiguration(): array
    {
        // The default command loads the upstream bootstrap, losing Apollo modules.
        // Keep Laravel's cache serialization/validation and change only composition.
        $app = require dirname(__DIR__, 5).'/apps/apollo/bootstrap.php';
        $app->useStoragePath($this->laravel->storagePath());
        $app->make(Kernel::class)->bootstrap();

        return $app['config']->all();
    }
}
