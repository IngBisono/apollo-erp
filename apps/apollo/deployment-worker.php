<?php

declare(strict_types=1);

use Apollo\Platform\Runtime\DatabaseBindingRejected;
use Apollo\Platform\Runtime\RuntimeBootstrap;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Queue\Events\Looping;
use Illuminate\Support\Facades\DB;
use Symfony\Component\Console\Input\ArgvInput;

// Private fixed entrypoint. No command, connection, queue or flags from callers.
try {
    if (PHP_SAPI !== 'cli' || count($argv) !== 1 || getenv('APOLLO_RUNTIME_CONTEXT') === false) {
        throw new RuntimeException;
    }
    $app = require __DIR__.'/bootstrap.php';
    if (! $app->bound(RuntimeBootstrap::class)) {
        throw new RuntimeException;
    }
    $app->make(Kernel::class)->bootstrap();
    if (config('queue.default') !== 'database' || config('queue.connections.database.driver') !== 'database' ||
        config('queue.connections.database.table') !== 'jobs' ||
        ! in_array(config('queue.connections.database.connection'), [null, config('database.default')], true)) {
        throw new RuntimeException;
    }
    $ready = false;
    $app['events']->listen(Looping::class, function () use (&$ready): void {
        if ($ready) {
            return;
        }
        DB::table('jobs')->select('id')->limit(1)->get();
        fwrite(STDOUT, "Apollo deployment worker ready.\n");
        fflush(STDOUT);
        $ready = true;
    });
    exit($app->handleCommand(new ArgvInput(['apollo-worker', 'queue:work', 'database',
        '--sleep=1', '--tries=1', '--timeout=30', '--force', '--no-interaction', '--quiet'])));
} catch (DatabaseBindingRejected) {
    // Exit code 3 is the launcher's redacted signal for a binding rejection.
    fwrite(STDERR, "Apollo deployment worker unavailable.\n");
    exit(3);
} catch (Throwable) {
    fwrite(STDERR, "Apollo deployment worker unavailable.\n");
    exit(1);
}
