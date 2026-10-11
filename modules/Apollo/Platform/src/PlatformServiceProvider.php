<?php

declare(strict_types=1);

namespace Apollo\Platform;

use Apollo\Platform\Console\AboutCommand;
use Apollo\Platform\Interfaces\ApiFailureBoundary;
use Apollo\Platform\Interfaces\ObservabilityMiddleware;
use Apollo\Platform\Observability\DiagnosticRetention;
use Apollo\Platform\Observability\DiagnosticWriter;
use Apollo\Platform\Observability\ObservationStore;
use Apollo\Platform\Observability\ObserveCommand;
use Apollo\Platform\Observability\SafeExceptionHandler;
use Apollo\Platform\Observability\SafeFailedJobProvider;
use Apollo\Platform\Observability\SafeWorkCommand;
use Apollo\Platform\Observability\TraceContext;
use Illuminate\Contracts\Debug\ExceptionHandler;
use Illuminate\Contracts\Http\Kernel as HttpKernelContract;
use Illuminate\Foundation\Http\Kernel as HttpKernel;
use Illuminate\Queue\Console\WorkCommand;
use Illuminate\Queue\Events\JobExceptionOccurred;
use Illuminate\Queue\Events\JobFailed;
use Illuminate\Queue\Events\JobProcessed;
use Illuminate\Queue\Events\JobProcessing;
use Illuminate\Queue\Events\JobTimedOut;
use Illuminate\Queue\Events\Looping;
use Illuminate\Queue\Events\WorkerStopping;
use Illuminate\Queue\Failed\DatabaseUuidFailedJobProvider;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\ServiceProvider;
use LogicException;

final class PlatformServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->singleton(TraceContext::class);
        $this->app->singleton(DiagnosticRetention::class, fn () => new DiagnosticRetention(storage_path('app/private/observability')));
        $this->app->singleton(DiagnosticWriter::class, fn () => new DiagnosticWriter(trace: $this->app->make(TraceContext::class), retention: $this->app->make(DiagnosticRetention::class)));
        $this->app->singleton(ObservationStore::class, fn () => new ObservationStore(storage_path('app/private/observability')));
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
        Queue::createPayloadUsing(fn () => ['apollo_trace' => $this->app->make(TraceContext::class)->envelope((string) config('app.key'))]);
        $started = [];
        $this->app['events']->listen(JobProcessing::class, function ($event) use (&$started): void {
            if (! $this->app->make(TraceContext::class)->receive($event->job->payload()['apollo_trace'] ?? null, (string) config('app.key'))) {
                $this->app->make(DiagnosticWriter::class)->write('observation.degraded', outcome: 'failed');
            }
            $started[spl_object_id($event->job)] = hrtime(true);
        });
        $finish = function ($event) use (&$started): void {
            $id = spl_object_id($event->job);
            if (isset($started[$id])) {
                $success = $event instanceof JobProcessed;
                if (! $this->app->make(ObservationStore::class)->record('queue', $success ? 200 : 500, (hrtime(true) - $started[$id]) / 1000000)) {
                    $this->app->make(DiagnosticWriter::class)->write('observation.degraded', outcome: 'failed');
                }
                // A retryable deadline bypasses WorkCommand's failure events.
                // Terminal timeouts already finished via JobFailed, so the
                // started guard also prevents duplicate records and RED samples.
                if ($event instanceof JobTimedOut) {
                    $this->app->make(DiagnosticWriter::class)->write('queue.attempt', outcome: 'failed');
                }
                unset($started[$id]);
            }
            // Except for JobTimedOut above, WorkCommand emits the attempt record;
            // the next JobProcessing resets context before any subsequent job.
        };
        foreach ([JobProcessed::class, JobFailed::class, JobExceptionOccurred::class, JobTimedOut::class] as $event) {
            $this->app['events']->listen($event, $finish);
        }
        foreach ([Looping::class, WorkerStopping::class] as $event) {
            $this->app['events']->listen($event, fn () => $this->app->make(TraceContext::class)->start('cli'));
        }
        // Global ordering includes framework 404/405 failures before route
        // middleware. The boundary itself is restricted to Apollo API v1.
        $this->callAfterResolving(HttpKernelContract::class, function (HttpKernel $kernel): void {
            $kernel->prependMiddleware(ApiFailureBoundary::class);
            $kernel->prependMiddleware(ObservabilityMiddleware::class);
        });
        // Domain services will use this business timezone; persisted instants remain UTC.
        $this->app['config']->set('apollo.business_timezone', 'America/Santo_Domingo');
        $this->app->setLocale('es');
        $this->app['config']->set('app.fallback_locale', 'en');
        $this->app['translator']->setFallback('en');
        $this->app['config']->set('app.timezone', 'UTC');
        date_default_timezone_set('UTC');

        if ($this->app->runningInConsole()) {
            $this->commands([AboutCommand::class, ObserveCommand::class]);
        }
    }
}
