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
    // libpq sends these fixed limits when opening the connection. Bootstrap
    // itself verifies the database binding, before a cleanup transaction exists.
    if (! putenv('PGOPTIONS=-c statement_timeout=10000 -c lock_timeout=5000') ||
        ! putenv('PGCONNECT_TIMEOUT=5')) {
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
        $app->make(MfaRecoveryMaintenance::class)->run($installation->operatorId, new DateTimeImmutable);
    });
    echo "Apollo identity maintenance completed.\n";
} catch (Throwable) {
    fwrite(STDERR, "Apollo identity maintenance unavailable.\n");
    exit(1);
}
