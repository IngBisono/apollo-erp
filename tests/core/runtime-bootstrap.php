<?php

declare(strict_types=1);

use Apollo\Platform\Contracts\OwnerPolicyRegistry;
use Apollo\Platform\Contracts\VerifiedInstallation;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\Cache;

if (PHP_SAPI !== 'cli' || getenv('APOLLO_RUNTIME_TEST_ENABLED') !== '1' ||
    ! in_array($argv[1] ?? '', ['inspect', 'write-cache', 'read-cache', 'tamper-key', 'tamper-path',
        'tamper-key-history', 'tamper-driver', 'tamper-sslmode', 'tamper-read-connection', 'tamper-direct-connection'], true)) {
    exit(1);
}

try {
    $app = require dirname(__DIR__, 2).'/apps/apollo/bootstrap.php';
    $app->make(Kernel::class)->bootstrap();
    if (! $app->bound(VerifiedInstallation::class)) {
        throw new RuntimeException('Verified installation must be explicitly published by runtime bootstrap.');
    }
    $installation = $app->make(VerifiedInstallation::class);
    if (! $app->bound(OwnerPolicyRegistry::class) || ! $app->make(OwnerPolicyRegistry::class) instanceof OwnerPolicyRegistry) {
        throw new RuntimeException('Owner policy registry must be explicitly published by dedicated bootstrap.');
    }
    if (array_keys(get_object_vars($installation)) !== ['operatorId', 'installationId'] ||
        $installation->operatorId !== config('apollo.operator_id') ||
        $installation->installationId !== config('apollo_runtime.installation_id')) {
        throw new RuntimeException('Verified installation must match the bound dedicated context.');
    }
    $command = $argv[1];
    if ($command === 'write-cache') {
        Cache::put('runtime-isolation-control', config('apollo.operator_id'), 600);
        $lock = Cache::lock('runtime-isolation-lock-control', 10);
        if (! $lock->get() || ! $lock->release()) {
            throw new RuntimeException('Synthetic cache lock failed.');
        }
    }
    if (str_starts_with($command, 'tamper-')) {
        $config = config()->all();
        if ($command === 'tamper-key') {
            $config['app']['key'] = 'base64:'.base64_encode(str_repeat('z', 32));
        } elseif ($command === 'tamper-path') {
            $config['cache']['stores']['file']['path'] = dirname($app->storagePath());
        } elseif ($command === 'tamper-key-history') {
            $config['app']['previous_keys'] = ['base64:'.base64_encode(str_repeat('z', 32))];
        } elseif ($command === 'tamper-driver') {
            $config['database']['connections']['pgsql']['driver'] = 'mysql';
        } elseif ($command === 'tamper-read-connection') {
            $config['database']['connections']['pgsql']['read'] = ['database' => 'foreign_database'];
        } elseif ($command === 'tamper-direct-connection') {
            $config['database']['connections']['pgsql']['connect_via_database'] = 'foreign_database';
        } else {
            $config['database']['connections']['pgsql']['sslmode'] = 'require';
        }
        file_put_contents($app->getCachedConfigPath(), '<?php return '.var_export($config, true).';');
        echo "Synthetic cache changed.\n";
        exit(0);
    }
    echo json_encode([
        'operator'         => config('apollo.operator_id'), 'database' => config('database.connections.pgsql.database'),
        'environment'      => $app->environment(), 'environment_file' => $app->environmentFilePath(),
        'storage'          => $app->storagePath(), 'config_cache' => $app->getCachedConfigPath(),
        'packages_cache'   => $app->getCachedPackagesPath(), 'services_cache' => $app->getCachedServicesPath(),
        'routes_cache'     => $app->getCachedRoutesPath(), 'events_cache' => $app->getCachedEventsPath(),
        'file_cache'       => config('cache.stores.file.path'), 'compiled_views' => config('view.compiled'),
        'private_files'    => config('filesystems.disks.local.root'), 'cookie' => config('session.cookie'),
        'cached'           => $app->make('config_loaded_from_cache'), 'key_fingerprint' => hash('sha256', config('app.key')),
        'sslmode'          => config('database.connections.pgsql.sslmode'),
        'cache_driver'     => config('cache.default'),
        'cache_connection' => config('cache.stores.database.connection'),
        'cache_table'      => config('cache.stores.database.table'),
        'cache_lock_table' => config('cache.stores.database.lock_table') ?? 'cache_locks',
        'cache_value'      => $command === 'read-cache' ? Cache::get('runtime-isolation-control') : null,
    ], JSON_THROW_ON_ERROR);
} catch (Throwable) {
    fwrite(STDERR, "Synthetic runtime probe unavailable.\n");
    exit(1);
}
