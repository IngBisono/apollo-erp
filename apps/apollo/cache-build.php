<?php

declare(strict_types=1);

use Apollo\Identity\IdentityServiceProvider;
use Apollo\Platform\PlatformServiceProvider;
use Apollo\Platform\Runtime\ExecutableCache;
use Apollo\Platform\Runtime\RuntimeBootstrap;
use Illuminate\Container\Container;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Events\Dispatcher;
use Illuminate\Routing\Router;
use Symfony\Component\Console\Output\BufferedOutput;

// Private control-plane entrypoint for ADR-0027 protected Laravel cache builds.
if (PHP_SAPI !== 'cli' || ! in_array(array_slice($argv, 1), [[], ['build'], ['verify']], true) ||
    getenv('APOLLO_RUNTIME_CONTEXT') === false ||
    getenv('LARAVEL_STORAGE_PATH') === false ||
    getenv('APP_CONFIG_CACHE') === false) {
    fwrite(STDERR, "Deployment cache build unavailable.\n");
    exit(1);
}

$mode = $argv[1] ?? 'build';

try {
    umask(0077);
    $root = dirname(__DIR__, 2);
    $loader = require $root.'/apps/core/vendor/autoload.php';
    $loader->addPsr4('Apollo\\Platform\\', $root.'/modules/Apollo/Platform/src');
    $loader->addPsr4('Apollo\\Identity\\', $root.'/modules/Apollo/Identity/src');

    $runtimeJson = (string) getenv('APOLLO_RUNTIME_CONTEXT');
    $buildStorage = (string) getenv('LARAVEL_STORAGE_PATH');
    $cacheDirectory = dirname((string) getenv('APP_CONFIG_CACHE'));
    $buildRoot = dirname($cacheDirectory);

    $app = require $root.'/apps/core/bootstrap/app.php';
    $bootstrap = RuntimeBootstrap::attachCacheBuild($app, $runtimeJson, $buildStorage, $cacheDirectory);

    if ($mode === 'build') {
        $existing = scandir($cacheDirectory);
        if ($existing === false || array_values(array_diff($existing, ['.', '..'])) !== []) {
            throw new RuntimeException('Cache build directory is not empty.');
        }

        $app->register(PlatformServiceProvider::class);
        $app->register(IdentityServiceProvider::class);
        $kernel = $app->make(Kernel::class);
        $kernel->bootstrap();

        $output = new BufferedOutput;
        if ($kernel->call('package:discover', [], $output) !== 0) {
            throw new RuntimeException('Package discovery failed.');
        }
        if ($kernel->call('event:cache', [], $output) !== 0) {
            throw new RuntimeException('Event cache generation failed.');
        }

        $routes = $app['router']->getRoutes();
        $routes->refreshNameLookups();
        $routes->refreshActionLookups();
        if (count($routes) === 0) {
            throw new RuntimeException('Application has no routes.');
        }
        foreach ($routes as $route) {
            $route->prepareForSerialization();
        }
        $stub = file_get_contents($root.'/apps/core/vendor/laravel/framework/src/Illuminate/Foundation/Console/stubs/routes.stub');
        if (! is_string($stub) || ! str_contains($stub, '{{routes}}')) {
            throw new RuntimeException('Route cache stub unavailable.');
        }
        $routesPhp = str_replace('{{routes}}', var_export($routes->compile(), true), $stub);
        if (file_put_contents($app->getCachedRoutesPath(), $routesPhp) !== strlen($routesPhp)) {
            throw new RuntimeException('Route cache write failed.');
        }

        $finalConfig = $bootstrap->finalizeConfigArray($app['config']->all(), $buildStorage);
        $configPhp = '<?php return '.var_export($finalConfig, true).';'.PHP_EOL;
        if (file_put_contents($app->getCachedConfigPath(), $configPhp) !== strlen($configPhp)) {
            throw new RuntimeException('Config cache write failed.');
        }

        foreach (ExecutableCache::FILES as $name) {
            $target = $cacheDirectory.DIRECTORY_SEPARATOR.$name;
            if (! chmod($target, 0600)) {
                throw new RuntimeException('Cache permission normalization failed.');
            }
        }
    } else {
        // Standalone verify skips kernel bootstrap, so load the protected
        // environment explicitly without booting providers.
        $bootstrap->loadEnvironment();
    }

    clearstatcache(true);
    $entries = scandir($cacheDirectory);
    if ($entries === false) {
        throw new RuntimeException('Cache directory unreadable.');
    }
    $actual = array_values(array_diff($entries, ['.', '..']));
    sort($actual);
    $expected = array_values(ExecutableCache::FILES);
    sort($expected);
    if ($actual !== $expected) {
        throw new RuntimeException('Cache file set mismatch.');
    }

    $normalizedBuildRoot = str_replace('\\', '/', $buildRoot);
    $normalizedCustodyRoot = str_replace('\\', '/', dirname($buildRoot));
    $runtimeRoot = str_replace('\\', '/', (string) (json_decode($runtimeJson, true, 16, JSON_THROW_ON_ERROR)['runtime_root'] ?? ''));
    $checkCustody = $normalizedCustodyRoot !== '' && $normalizedCustodyRoot !== '/' &&
        $runtimeRoot !== $normalizedCustodyRoot && ! str_starts_with($runtimeRoot, $normalizedCustodyRoot.'/');
    foreach ($expected as $name) {
        $file = $cacheDirectory.DIRECTORY_SEPARATOR.$name;
        $info = lstat($file);
        if (! is_array($info) || ! is_file($file) || is_link($file) || $info['nlink'] !== 1 ||
            $info['size'] < 1 || $info['size'] > 8 * 1024 * 1024 ||
            (PHP_OS_FAMILY !== 'Windows' && ($info['mode'] & 0177777) !== 0100600)) {
            throw new RuntimeException('Invalid generated cache metadata.');
        }
        $bytes = file_get_contents($file);
        if (! is_string($bytes) || RuntimeBootstrap::containsPath($bytes, $normalizedBuildRoot) ||
            ($checkCustody && RuntimeBootstrap::containsPath($bytes, $normalizedCustodyRoot))) {
            throw new RuntimeException('Cache leaked private build path.');
        }
    }

    $configLoaded = require $cacheDirectory.DIRECTORY_SEPARATOR.'config.php';
    if (! is_array($configLoaded)) {
        throw new RuntimeException('Invalid config cache.');
    }
    $bootstrap->assertCachedConfigArray($configLoaded);

    $packagesLoaded = require $cacheDirectory.DIRECTORY_SEPARATOR.'packages.php';
    $eventsLoaded = require $cacheDirectory.DIRECTORY_SEPARATOR.'events.php';
    $servicesLoaded = require $cacheDirectory.DIRECTORY_SEPARATOR.'services.php';
    if (! is_array($packagesLoaded) || ! is_array($eventsLoaded) || ! is_array($servicesLoaded) ||
        ! is_array($servicesLoaded['providers'] ?? null) ||
        ! is_array($servicesLoaded['eager'] ?? null) ||
        ! is_array($servicesLoaded['deferred'] ?? null)) {
        throw new RuntimeException('Invalid package/service/event cache.');
    }
    if (array_intersect($servicesLoaded['providers'], [
        'App\\Providers\\Filament\\AdminPanelProvider',
        'App\\Providers\\Filament\\CustomerPanelProvider',
    ]) !== []) {
        throw new RuntimeException('Forbidden panel provider in service cache.');
    }

    $previousContainer = Container::getInstance();
    $probeContainer = new Container;
    $probeRouter = new Router(new Dispatcher($probeContainer), $probeContainer);
    $probeContainer->instance('router', $probeRouter);
    Container::setInstance($probeContainer);
    try {
        require $cacheDirectory.DIRECTORY_SEPARATOR.'routes-v7.php';
    } finally {
        Container::setInstance($previousContainer);
    }
    if (count($probeRouter->getRoutes()) === 0 ||
        $probeRouter->getRoutes()->getByAction('Apollo\\Identity\\Interfaces\\SessionController@show') === null) {
        throw new RuntimeException('Missing Apollo routes in route cache.');
    }
} catch (Throwable) {
    fwrite(STDERR, "Deployment cache build unavailable.\n");
    exit(1);
}
