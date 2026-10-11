<?php

declare(strict_types=1);

namespace Apollo\Platform\Runtime;

use Illuminate\Contracts\Foundation\Application;
use Illuminate\Foundation\Application as FoundationApplication;
use Illuminate\Foundation\Bootstrap\RegisterProviders;
use RuntimeException;

final class RuntimeRegisterProviders extends RegisterProviders
{
    private const PANELS = ['App\\Providers\\Filament\\AdminPanelProvider',
        'App\\Providers\\Filament\\CustomerPanelProvider'];

    public function bootstrap(Application $app): void
    {
        if (! $app instanceof FoundationApplication) {
            throw new RuntimeException('Deployment bootstrap unavailable.');
        }
        if ($app->make('config_loaded_from_cache') === false) {
            $this->mergeAdditionalProviders($app);
            $app->make('config')->set('app.providers', array_values(array_diff(
                $app->make('config')->get('app.providers'), self::PANELS)));
        }
        // A stale/cross-profile cache cannot silently reactivate upstream panels.
        if (array_intersect($app->make('config')->get('app.providers'), self::PANELS) !== []) {
            throw new RuntimeException('Deployment bootstrap unavailable.');
        }
        $app->registerConfiguredProviders();
    }
}
