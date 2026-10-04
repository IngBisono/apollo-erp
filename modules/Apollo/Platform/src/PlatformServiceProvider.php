<?php

declare(strict_types=1);

namespace Apollo\Platform;

use Apollo\Platform\Console\AboutCommand;
use Illuminate\Support\ServiceProvider;

final class PlatformServiceProvider extends ServiceProvider
{
    public function boot(): void
    {
        // Domain services will use this business timezone; persisted instants remain UTC.
        $this->app['config']->set('apollo.business_timezone', 'America/Santo_Domingo');
        $this->app->setLocale('es');
        $this->app['config']->set('app.fallback_locale', 'en');
        $this->app['translator']->setFallback('en');
        $this->app['config']->set('app.timezone', 'UTC');
        date_default_timezone_set('UTC');

        if ($this->app->runningInConsole()) {
            $this->commands([AboutCommand::class]);
        }
    }
}
