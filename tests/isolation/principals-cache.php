<?php

declare(strict_types=1);

use Apollo\Platform\Runtime\ExecutableCache;

require dirname(__DIR__, 2).'/modules/Apollo/Platform/src/Runtime/ExecutableCache.php';

// Only synthetic cache files in the disposable fixture are evaluated.
try {
    if ($argv[1] === 'calibrate') {
        require $argv[2].'/cache/config.php';
    } else {
        ExecutableCache::assertComplete($argv[2]);
        foreach (ExecutableCache::FILES as $name) {
            require $argv[2].'/bootstrap-cache/'.$name;
        }
    }
} catch (RuntimeException $error) {
    if ($error->getMessage() !== 'Deployment executable cache unavailable.') {
        throw $error;
    }
    fwrite(STDERR, "Protected executable cache rejected.\n");
    exit(7);
}
