<?php

declare(strict_types=1);

namespace Apollo\Platform;

use Apollo\Platform\Console\AboutCommand;
use Apollo\Platform\Interfaces\ApiFailureBoundary;
use Apollo\Platform\Observability\DiagnosticWriter;
use Apollo\Platform\Observability\SafeExceptionHandler;
use Apollo\Platform\Observability\SafeFailedJobProvider;
use Apollo\Platform\Observability\SafeWorkCommand;
use Illuminate\Contracts\Debug\ExceptionHandler;
use Illuminate\Contracts\Http\Kernel as HttpKernelContract;
use Illuminate\Foundation\Http\Kernel as HttpKernel;
use Illuminate\Queue\Console\WorkCommand;
use Illuminate\Queue\Failed\DatabaseUuidFailedJobProvider;
use Illuminate\Support\ServiceProvider;
use LogicException;

final class PlatformServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->singleton(DiagnosticWriter::class);
        $this->app->singleton(ExceptionHandler::class, SafeExceptionHandler::class);
    }

    public function boot(): void
    {
        $this->app->extend('queue.failer', function ($provider): SafeFailedJobProvider {
            if (! $provider instanceof DatabaseUuidFailedJobProvider) {
                throw new LogicException('Apollo requires database UUID failed-job storage.');
            }

            return new SafeFailedJobProvider($this->app['db'], config('queue.failed.database'), config('queue.failed.table'));
        });
        $this->app->extend(WorkCommand::class, fn () => new SafeWorkCommand($this->app['queue.worker'], $this->app['cache.store']));
        // Global ordering includes framework 404/405 failures before route
        // middleware. The boundary itself is restricted to Apollo API v1.
        $this->callAfterResolving(HttpKernelContract::class, function (HttpKernel $kernel): void {
            $kernel->prependMiddleware(ApiFailureBoundary::class);
        });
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
