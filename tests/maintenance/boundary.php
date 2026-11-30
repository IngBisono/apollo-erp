<?php

declare(strict_types=1);

use Apollo\Identity\Application\MfaRecoveryMaintenance;
use Apollo\Identity\Domain\AccessDenied;
use Illuminate\Contracts\Console\Kernel;

// Synthetic dedicated runtime only; no configurable timestamp in the real CLI.
try {
    $app = require __DIR__.'/../../apps/apollo/bootstrap.php';
    $app->make(Kernel::class)->bootstrap();
    $maintenance = $app->make(MfaRecoveryMaintenance::class);
    foreach (['', 'operator-a/../b', "operator-lifecycle\n"] as $invalid) {
        try {
            $maintenance->run($invalid, new DateTimeImmutable('2099-01-01T00:00:00Z'));
            throw new RuntimeException;
        } catch (AccessDenied) {
            // A malformed scope never reaches persistence.
        }
    }
    $maintenance->run('operator-lifecycle', new DateTimeImmutable('2099-01-01T00:00:00Z'));
    echo "Apollo maintenance boundary verified.\n";
} catch (Throwable) {
    fwrite(STDERR, "Synthetic maintenance boundary failed.\n");
    exit(1);
}
