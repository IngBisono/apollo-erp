<?php

declare(strict_types=1);

namespace Apollo\Platform\Console;

use Illuminate\Contracts\Console\Kernel;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Console\ConfigCacheCommand;
use LogicException;

final class CacheConfigurationCommand extends ConfigCacheCommand
{
    /** @return array<string, mixed> */
    protected function getFreshConfiguration(): array
    {
        // The default command loads the upstream bootstrap, losing Apollo modules.
        // Keep Laravel's cache serialization/validation and change only composition.
        $app = require dirname(__DIR__, 5).'/apps/apollo/bootstrap.php';
        $current = $this->laravel;
        if (! $current instanceof Application) {
            throw new LogicException('Apollo requires the Laravel foundation application.');
        }
        $app->useStoragePath($current->storagePath());
        $app->useEnvironmentPath($current->environmentPath());
        $app->loadEnvironmentFrom($current->environmentFile());
        $app->make(Kernel::class)->bootstrap();

        return $app['config']->all();
    }
}
