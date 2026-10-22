<?php

declare(strict_types=1);

use Apollo\Identity\Application\MfaRecoveryMaintenance;
use Apollo\Platform\Contracts\VerifiedInstallation;
use Apollo\Platform\Runtime\RuntimeBootstrap;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;

try {
    if (PHP_SAPI !== 'cli' || count($argv) !== 1 || getenv('APOLLO_RUNTIME_CONTEXT') === false) {
        throw new RuntimeException;
    }
    $app = require __DIR__.'/bootstrap.php';
    if (! $app->bound(RuntimeBootstrap::class)) {
        throw new RuntimeException;
    }
    // A fresh process validates private configuration and the actual database
    // binding before resolving any Identity service on every scheduled pass.
    $app->make(Kernel::class)->bootstrap();
    $installation = $app->make(VerifiedInstallation::class);
    DB::transaction(function () use ($app, $installation): void {
        // Bound server-side work too: killing PHP alone need not interrupt a
        // PostgreSQL statement immediately. These settings end with this pass.
        DB::statement("SET LOCAL statement_timeout = '10s'");
        DB::statement("SET LOCAL lock_timeout = '5s'");
        $app->make(MfaRecoveryMaintenance::class)->run($installation->operatorId, new DateTimeImmutable);
    });
    echo "Apollo identity maintenance completed.\n";
} catch (Throwable) {
    fwrite(STDERR, "Apollo identity maintenance unavailable.\n");
    exit(1);
}
