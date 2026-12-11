<?php

declare(strict_types=1);

namespace Apollo\Platform\Runtime;

use Apollo\Platform\Contracts\OwnerPolicyRegistry;
use Apollo\Platform\Contracts\VerifiedInstallation;
use Dotenv\Dotenv;
use Illuminate\Database\DatabaseServiceProvider;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Bootstrap\LoadConfiguration;
use Illuminate\Foundation\Bootstrap\LoadEnvironmentVariables;
use Illuminate\Foundation\Bootstrap\RegisterProviders;
use Illuminate\Support\Env;
use RuntimeException;
use Throwable;

final class RuntimeBootstrap
{
    private const FIELDS = ['schema_version', 'operator_id', 'installation_id', 'environment', 'release_sha',
        'core_revision', 'runtime_root', 'database_name', 'trusted_origin', 'cookie_name', 'key_reference'];

    private const PROJECTED_FIELDS = ['schema_version', 'operator_id', 'installation_id', 'environment',
        'runtime_root', 'database_name', 'trusted_origin', 'cookie_name'];

    private const ENV_FIELDS = ['APP_KEY', 'DB_HOST', 'DB_PORT', 'DB_USERNAME', 'DB_PASSWORD', 'DB_SSLMODE', 'APOLLO_LOCAL_SMTP_PORT'];

    /** @var list<string> */
    public const REQUIRED_RUNTIME_DIRECTORIES = [
        'environment',
        'cache',
        'storage',
        'storage/app/private',
        'storage/app/public',
        'storage/framework/cache/data',
        'storage/framework/sessions',
        'storage/framework/views',
        'storage/logs',
    ];

    /** @var array<string, string>|null */
    private ?array $credentials = null;

    /** @param array<string, mixed> $descriptor */
    private function __construct(private readonly array $descriptor, public readonly bool $protectedCaches) {}

    public static function attach(Application $app, string $json): void
    {
        try {
            ['descriptor' => $descriptor, 'protectedCaches' => $protectedCaches] = self::parseDescriptor($json, false);
            $context = new self($descriptor, $protectedCaches);
            $context->configurePaths($app);
            $app->instance(self::class, $context);
            // Never let --env or .env.apollo.<environment> select another file.
            // The dedicated loader also validates the private file on cached boots.
            $app->singleton(LoadEnvironmentVariables::class, RuntimeEnvironmentLoader::class);
            $app->singleton(RegisterProviders::class, RuntimeRegisterProviders::class);
            $app->afterBootstrapping(RegisterProviders::class, RuntimeCanonicalAuth::attach(...));
            $app->afterBootstrapping(LoadConfiguration::class, fn (Application $application) => $context->guardConfiguration($application));
        } catch (Throwable) {
            self::fail();
        }
    }

    public static function attachCacheBuild(Application $app, string $json, string $buildStorage, string $cacheDirectory): self
    {
        try {
            ['descriptor' => $descriptor] = self::parseDescriptor($json, true);
            $context = new self($descriptor, true);
            $context->configureCacheBuildPaths($app, $buildStorage, $cacheDirectory);
            $app->instance(self::class, $context);
            $app->singleton(LoadEnvironmentVariables::class, RuntimeEnvironmentLoader::class);
            $app->singleton(RegisterProviders::class, RuntimeRegisterProviders::class);
            $app->afterBootstrapping(RegisterProviders::class, RuntimeCanonicalAuth::attach(...));
            $app->afterBootstrapping(
                LoadConfiguration::class,
                fn (Application $application) => $context->prepareCacheBuildConfiguration($application, $buildStorage)
            );

            return $context;
        } catch (Throwable) {
            self::fail();
        }
    }

    /** @return array{descriptor: array<string, mixed>, protectedCaches: bool} */
    private static function parseDescriptor(string $json, bool $cacheBuild): array
    {
        if (strlen($json) > 16384) {
            self::fail();
        }
        $descriptor = json_decode($json, true, 16, JSON_THROW_ON_ERROR);
        if (! is_array($descriptor)) {
            self::fail();
        }
        $keys = array_keys($descriptor);
        $protectedCaches = $cacheBuild || (PHP_OS_FAMILY === 'Linux' && ! array_key_exists('release_sha', $descriptor));
        $fields = $protectedCaches ? self::PROJECTED_FIELDS : self::FIELDS;
        $expected = $fields;
        sort($keys);
        sort($expected);
        if ($keys !== $expected || $descriptor['schema_version'] !== 1) {
            self::fail();
        }
        foreach ($fields as $field) {
            if ($field !== 'schema_version' && (! is_string($descriptor[$field]) ||
                strlen($descriptor[$field]) < 1 || strlen($descriptor[$field]) > 4096 ||
                preg_match('/[\x00-\x1f\x7f]/', $descriptor[$field]))) {
                self::fail();
            }
        }
        if (! in_array($descriptor['environment'], ['local', 'preview', 'staging'], true)) {
            self::fail();
        }
        ksort($descriptor);

        return ['descriptor' => $descriptor, 'protectedCaches' => $protectedCaches];
    }

    private function configureCacheBuildPaths(Application $app, string $buildStorage, string $cacheDirectory): void
    {
        $root = $this->descriptor['runtime_root'];
        $this->directory($root);
        $this->assertDisjointFromCheckout($root);
        $this->directory($this->file('environment'));
        self::regularFile($this->file('environment/.env.apollo'));

        $this->directory($buildStorage);
        $this->directory($cacheDirectory);
        $this->assertDisjointFromCheckout($buildStorage);
        $this->assertDisjointFromCheckout($cacheDirectory);
        $canonicalRoot = self::path($root);
        foreach ([$buildStorage, $cacheDirectory] as $buildPath) {
            $canonicalBuild = self::path($buildPath);
            if ($canonicalBuild === $canonicalRoot ||
                str_starts_with($canonicalBuild, $canonicalRoot.DIRECTORY_SEPARATOR) ||
                str_starts_with($canonicalRoot, $canonicalBuild.DIRECTORY_SEPARATOR)) {
                self::fail();
            }
        }
        if (self::path(dirname($buildStorage)) !== self::path(dirname($cacheDirectory))) {
            self::fail();
        }
        foreach (self::REQUIRED_RUNTIME_DIRECTORIES as $part) {
            if (str_starts_with($part, 'storage/')) {
                $this->directory($buildStorage.DIRECTORY_SEPARATOR.str_replace('/', DIRECTORY_SEPARATOR, substr($part, 8)));
            }
        }
        $app->useEnvironmentPath($this->file('environment'))->loadEnvironmentFrom('.env.apollo');
        $app->useStoragePath($buildStorage);
        if (PHP_OS_FAMILY === 'Windows') {
            $app->addAbsoluteCachePathPrefix(substr($root, 0, 3));
            $app->addAbsoluteCachePathPrefix(substr($cacheDirectory, 0, 3));
        }
        foreach (ExecutableCache::FILES as $method => $name) {
            if (self::path($app->$method()) !== self::path($cacheDirectory.DIRECTORY_SEPARATOR.$name)) {
                self::fail();
            }
        }
    }

    private function assertDisjointFromCheckout(string $directory): void
    {
        $checkout = dirname(__DIR__, 5);
        $canonical = self::path($directory);
        $code = self::path($checkout);
        if ($canonical === $code || str_starts_with($canonical, $code.DIRECTORY_SEPARATOR) ||
            str_starts_with($code, $canonical.DIRECTORY_SEPARATOR)) {
            self::fail();
        }
    }

    private function configurePaths(Application $app): void
    {
        $root = $this->descriptor['runtime_root'];
        $this->directory($root);
        $this->assertDisjointFromCheckout($root);
        foreach (self::REQUIRED_RUNTIME_DIRECTORIES as $part) {
            $this->directory($this->file($part));
        }
        $cacheRoot = $this->protectedCaches ? 'bootstrap-cache' : 'cache';
        if ($this->protectedCaches) {
            ExecutableCache::assertComplete($root);
        } else {
            $protected = $this->file('bootstrap-cache');
            if (PHP_OS_FAMILY === 'Linux' && (file_exists($protected) || is_link($protected))) {
                self::fail();
            }
            foreach (ExecutableCache::FILES as $name) {
                $file = $this->file($cacheRoot.'/'.$name);
                if (file_exists($file) || is_link($file)) {
                    self::regularFile($file);
                }
            }
        }
        self::regularFile($this->file('environment/.env.apollo'));
        $app->useEnvironmentPath($this->file('environment'))->loadEnvironmentFrom('.env.apollo');
        $app->useStoragePath($this->file('storage'));
        if (PHP_OS_FAMILY === 'Windows') {
            // Laravel otherwise treats a drive-root cache path as relative.
            $app->addAbsoluteCachePathPrefix(substr($root, 0, 3));
        }
        foreach (ExecutableCache::FILES as $method => $name) {
            if (self::path($app->$method()) !== self::path($this->file($cacheRoot.'/'.$name))) {
                self::fail();
            }
        }
    }

    public function loadEnvironment(): void
    {
        try {
            $values = self::readEnvironment($this->file('environment/.env.apollo'))['values'];
            foreach ($values as $name => $value) {
                $repository = Env::getRepository();
                if (! $repository->set($name, $value) && $repository->get($name) !== $value) {
                    // A second operator must not reuse the same PHP process/environment.
                    self::fail();
                }
            }
            $this->credentials = $values;
        } catch (Throwable) {
            self::fail();
        }
    }

    /**
     * @internal Offline adoption fingerprints the same bytes that runtime validates.
     *
     * @return array{values: array<string, string>, fingerprint: string}
     */
    public static function readEnvironment(string $file): array
    {
        try {
            self::regularFile($file);
            $contents = @file_get_contents($file, false, null, 0, 65537);
            if (! is_string($contents) || strlen($contents) > 65536) {
                self::fail();
            }
            $values = Dotenv::parse($contents);
            if (array_diff(array_keys($values), self::ENV_FIELDS) !== []) {
                self::fail();
            }
            foreach (['APP_KEY', 'DB_HOST', 'DB_PORT', 'DB_USERNAME', 'DB_PASSWORD'] as $key) {
                if (! isset($values[$key]) || $values[$key] === '') {
                    self::fail();
                }
            }
            $key = str_starts_with($values['APP_KEY'], 'base64:') ? base64_decode(substr($values['APP_KEY'], 7), true) : false;
            if (! is_string($key) || strlen($key) !== 32 || ! ctype_digit($values['DB_PORT']) ||
                (int) $values['DB_PORT'] < 1 || (int) $values['DB_PORT'] > 65535 ||
                ! preg_match('/\A[A-Za-z0-9._:-]{1,253}\z/', $values['DB_HOST']) ||
                ! preg_match('/\A[A-Za-z_][A-Za-z0-9_$]{0,62}\z/', $values['DB_USERNAME'])) {
                self::fail();
            }
            $values['DB_SSLMODE'] ??= 'prefer';
            if (isset($values['APOLLO_LOCAL_SMTP_PORT']) &&
                (! preg_match('/\A[1-9][0-9]{0,4}\z/', $values['APOLLO_LOCAL_SMTP_PORT']) ||
                    (int) $values['APOLLO_LOCAL_SMTP_PORT'] > 65535)) {
                self::fail();
            }
            if (! in_array($values['DB_SSLMODE'], ['disable', 'allow', 'prefer', 'require', 'verify-ca', 'verify-full'], true)) {
                self::fail();
            }

            return ['values' => $values, 'fingerprint' => hash('sha256', $contents)];
        } catch (Throwable) {
            self::fail();
        }
    }

    private function prepareCacheBuildConfiguration(Application $app, string $buildStorage): void
    {
        $config = $app['config'];
        if ($this->credentials === null || $app->make('config_loaded_from_cache')) {
            self::fail();
        }
        $config->set('database.connections.pgsql.sslmode', $this->credentials['DB_SSLMODE']);
        $connection = $config->get('database.connections.pgsql');
        if (! is_array($connection)) {
            self::fail();
        }
        $config->set('database.connections', ['pgsql' => $connection]);
        $config->set('apollo_runtime', $this->descriptor);
        $config->set('apollo.operator_id', $this->descriptor['operator_id']);
        $config->set('apollo.frontend_origin', $this->descriptor['trusted_origin']);
        $config->set('filesystems.links', []);
        [$delivery, $smtp] = $this->localDeliverySettings();
        $config->set('apollo.local_delivery', $delivery);
        $config->set('mail.default', $delivery === null ? 'log' : 'smtp');
        if ($smtp !== null) {
            $config->set('mail.mailers.smtp', $smtp);
            $config->set('mail.from', ['address' => 'apollo@example.invalid', 'name' => 'Apollo']);
        }
        $disks = $config->get('filesystems.disks');
        if (is_array($disks)) {
            foreach ($disks as $name => $disk) {
                if (is_array($disk) && ! empty($disk['serve'])) {
                    $config->set("filesystems.disks.{$name}", $this->rewriteStoragePaths($disk, $buildStorage));
                }
            }
        }
    }

    /**
     * @param  array<string, mixed>  $config
     * @return array<string, mixed>
     */
    private function rewriteStoragePaths(array $config, string $buildStorage): array
    {
        $normalizedBuild = str_replace('\\', '/', self::path($buildStorage));
        $normalizedRuntimeStorage = str_replace('\\', '/', $this->file('storage'));
        $normalizedBuildTemp = rtrim(str_replace('\\', '/', self::path(sys_get_temp_dir())), '/');
        $expectedBuildTemp = dirname($normalizedBuild, 2).'/tmp';
        $normalizedRuntimeTemp = str_replace('\\', '/', $this->file('tmp'));
        $rewrite = function (mixed $value) use (
            &$rewrite,
            $normalizedBuild,
            $normalizedRuntimeStorage,
            $normalizedBuildTemp,
            $expectedBuildTemp,
            $normalizedRuntimeTemp,
        ): mixed {
            if (is_string($value)) {
                $normalizedValue = str_replace('\\', '/', self::path($value));
                if ($normalizedValue === $normalizedBuild || str_starts_with($normalizedValue, $normalizedBuild.'/')) {
                    return $normalizedRuntimeStorage.substr($normalizedValue, strlen($normalizedBuild));
                }
                if ($normalizedBuildTemp === $expectedBuildTemp &&
                    ($normalizedValue === $normalizedBuildTemp || str_starts_with($normalizedValue, $normalizedBuildTemp.'/'))) {
                    return $normalizedRuntimeTemp.substr($normalizedValue, strlen($normalizedBuildTemp));
                }

                return $value;
            }
            if (is_array($value)) {
                $updated = [];
                foreach ($value as $key => $item) {
                    $nextKey = is_string($key) ? $rewrite($key) : $key;
                    $updated[$nextKey] = $rewrite($item);
                }

                return $updated;
            }

            return $value;
        };

        $final = $rewrite($config);
        if (! is_array($final)) {
            self::fail();
        }

        return $final;
    }

    /**
     * @param  array<string, mixed>  $config
     * @return array<string, mixed>
     */
    public function finalizeConfigArray(array $config, string $buildStorage): array
    {
        if ($this->credentials === null) {
            self::fail();
        }
        $normalizedBuild = str_replace('\\', '/', self::path($buildStorage));
        $final = $this->rewriteStoragePaths($config, $buildStorage);
        $this->assertConfigTree($final);
        $buildParent = str_replace('\\', '/', dirname($buildStorage));
        $buildCustody = str_replace('\\', '/', dirname($buildParent));
        $runtimeRoot = str_replace('\\', '/', self::path($this->descriptor['runtime_root']));
        $checkCustody = $buildCustody !== '' && $buildCustody !== '/' &&
            $runtimeRoot !== $buildCustody && ! str_starts_with($runtimeRoot, $buildCustody.'/');
        $containsBuildPath = function (mixed $value) use (
            &$containsBuildPath,
            $normalizedBuild,
            $buildParent,
            $buildCustody,
            $checkCustody,
        ): bool {
            if (is_string($value)) {
                return self::containsPath($value, $normalizedBuild) ||
                    self::containsPath($value, $buildParent) ||
                    ($checkCustody && self::containsPath($value, $buildCustody));
            }
            if (is_array($value)) {
                foreach ($value as $key => $item) {
                    if ((is_string($key) && $containsBuildPath($key)) || $containsBuildPath($item)) {
                        return true;
                    }
                }
            }

            return false;
        };
        if ($containsBuildPath($final)) {
            self::fail();
        }

        return $final;
    }

    /** @param array<string, mixed> $config */
    public function assertCachedConfigArray(array $config): void
    {
        if (($config['apollo_runtime'] ?? null) !== $this->descriptor) {
            self::fail();
        }
        $this->assertConfigTree($config);
    }

    /** @param array<string, mixed> $config */
    private function assertConfigTree(array $config): void
    {
        if ($this->credentials === null) {
            self::fail();
        }
        $get = static function (array $source, string $key): mixed {
            $cursor = $source;
            foreach (explode('.', $key) as $segment) {
                if (! is_array($cursor) || ! array_key_exists($segment, $cursor)) {
                    return null;
                }
                $cursor = $cursor[$segment];
            }

            return $cursor;
        };
        $expected = [
            'app.env'                             => $this->descriptor['environment'], 'app.debug' => false,
            'app.url'                             => $this->descriptor['trusted_origin'], 'app.key' => $this->credentials['APP_KEY'],
            'app.cipher'                          => 'AES-256-CBC', 'app.previous_keys' => [], 'database.default' => 'pgsql',
            'database.connections.pgsql.driver'   => 'pgsql',
            'database.connections.pgsql.database' => $this->descriptor['database_name'],
            'database.connections.pgsql.host'     => $this->credentials['DB_HOST'],
            'database.connections.pgsql.port'     => $this->credentials['DB_PORT'],
            'database.connections.pgsql.username' => $this->credentials['DB_USERNAME'],
            'database.connections.pgsql.password' => $this->credentials['DB_PASSWORD'],
            'database.connections.pgsql.sslmode'  => $this->credentials['DB_SSLMODE'],
            'session.driver'                      => 'database', 'session.cookie' => $this->descriptor['cookie_name'],
            'session.http_only'                   => true, 'session.same_site' => 'lax',
            'session.secure'                      => str_starts_with($this->descriptor['trusted_origin'], 'https:'),
            'cache.default'                       => 'database', 'queue.default' => 'database',
            'apollo.operator_id'                  => $this->descriptor['operator_id'],
            'apollo.frontend_origin'              => $this->descriptor['trusted_origin'],
            'filesystems.links'                   => [],
        ];
        foreach ($expected as $name => $value) {
            if ($get($config, $name) !== $value) {
                self::fail();
            }
        }
        $providers = $get($config, 'app.providers');
        if (! is_array($providers) || array_intersect($providers, [
            'App\\Providers\\Filament\\AdminPanelProvider',
            'App\\Providers\\Filament\\CustomerPanelProvider',
        ]) !== []) {
            self::fail();
        }
        $connections = $get($config, 'database.connections');
        $connection = is_array($connections) && array_keys($connections) === ['pgsql'] ? $connections['pgsql'] : null;
        $keys = is_array($connection) ? array_keys($connection) : [];
        $allowed = ['driver', 'url', 'host', 'port', 'database', 'username', 'password',
            'charset', 'prefix', 'prefix_indexes', 'search_path', 'sslmode'];
        sort($keys);
        sort($allowed);
        if ($keys !== $allowed || $connection['charset'] !== 'utf8' || $connection['prefix'] !== '' ||
            $connection['prefix_indexes'] !== true || $connection['search_path'] !== 'public') {
            self::fail();
        }
        foreach (['database.connections.pgsql.url', 'session.domain'] as $name) {
            if (! in_array($get($config, $name), [null, ''], true)) {
                self::fail();
            }
        }
        foreach (['session.connection', 'queue.connections.database.connection',
            'cache.stores.database.connection', 'cache.stores.database.lock_connection'] as $name) {
            if (! in_array($get($config, $name), [null, 'pgsql'], true)) {
                self::fail();
            }
        }
        if ($get($config, 'cache.stores.database.driver') !== 'database' ||
            $get($config, 'cache.stores.database.table') !== 'cache' ||
            ! in_array($get($config, 'cache.stores.database.lock_table'), [null, 'cache_locks'], true)) {
            self::fail();
        }
        foreach (['cache.stores.file.path' => 'storage/framework/cache/data',
            'cache.stores.file.lock_path'  => 'storage/framework/cache/data',
            'session.files'                => 'storage/framework/sessions', 'view.compiled' => 'storage/framework/views',
            'filesystems.disks.local.root' => 'storage/app/private', 'filesystems.disks.public.root' => 'storage/app/public'] as $name => $part) {
            if (self::path((string) $get($config, $name)) !== self::path($this->file($part))) {
                self::fail();
            }
        }
        [$delivery, $smtp] = $this->localDeliverySettings();
        if ($get($config, 'apollo.local_delivery') !== $delivery ||
            $get($config, 'mail.default') !== ($delivery === null ? 'log' : 'smtp') ||
            ($smtp !== null && ($get($config, 'mail.mailers.smtp') !== $smtp ||
                $get($config, 'mail.from') !== ['address' => 'apollo@example.invalid', 'name' => 'Apollo']))) {
            self::fail();
        }
    }

    /** @return array{0: array<string, mixed>|null, 1: array<string, mixed>|null} */
    private function localDeliverySettings(): array
    {
        $port = $this->credentials['APOLLO_LOCAL_SMTP_PORT'] ?? null;
        if ($port === null) {
            return [null, null];
        }
        if (! preg_match('/\Ahttp:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\z/', $this->descriptor['trusted_origin'], $origin) ||
            (int) $origin[1] > 65535) {
            self::fail();
        }
        $delivery = ['origin' => $this->descriptor['trusted_origin'], 'smtp_host' => '127.0.0.1', 'smtp_port' => (int) $port];
        $smtp = ['transport' => 'smtp', 'scheme' => 'smtp', 'url' => null, 'host' => '127.0.0.1',
            'port'           => (int) $port, 'username' => null, 'password' => null, 'timeout' => 10,
            'local_domain'   => 'localhost', 'auto_tls' => false, 'require_tls' => false, 'verify_peer' => true];

        return [$delivery, $smtp];
    }

    private function guardConfiguration(Application $app): void
    {
        $config = $app['config'];
        if ($this->credentials === null || ($app->make('config_loaded_from_cache') &&
            $config->get('apollo_runtime') !== $this->descriptor)) {
            self::fail();
        }
        if (! $app->make('config_loaded_from_cache')) {
            // Upstream hardcodes "prefer". Adapt the explicit private profile
            // before providers open a connection; cached values must still match.
            $config->set('database.connections.pgsql.sslmode', $this->credentials['DB_SSLMODE']);
        }
        $expected = [
            'app.env'                             => $this->descriptor['environment'], 'app.debug' => false,
            'app.url'                             => $this->descriptor['trusted_origin'], 'app.key' => $this->credentials['APP_KEY'],
            'app.cipher'                          => 'AES-256-CBC', 'app.previous_keys' => [], 'database.default' => 'pgsql',
            'database.connections.pgsql.driver'   => 'pgsql',
            'database.connections.pgsql.database' => $this->descriptor['database_name'],
            'database.connections.pgsql.host'     => $this->credentials['DB_HOST'],
            'database.connections.pgsql.port'     => $this->credentials['DB_PORT'],
            'database.connections.pgsql.username' => $this->credentials['DB_USERNAME'],
            'database.connections.pgsql.password' => $this->credentials['DB_PASSWORD'],
            'database.connections.pgsql.sslmode'  => $this->credentials['DB_SSLMODE'],
            'session.driver'                      => 'database', 'session.cookie' => $this->descriptor['cookie_name'],
            'session.http_only'                   => true, 'session.same_site' => 'lax',
            'session.secure'                      => str_starts_with($this->descriptor['trusted_origin'], 'https:'),
            'cache.default'                       => 'database', 'queue.default' => 'database',
        ];
        foreach ($expected as $name => $value) {
            if ($config->get($name) !== $value) {
                self::fail();
            }
        }
        // Read/write hosts, PDO options or connect_via_database could make the
        // framework use a different connection from the one being certified.
        $connection = $config->get('database.connections.pgsql');
        $keys = is_array($connection) ? array_keys($connection) : [];
        $allowed = ['driver', 'url', 'host', 'port', 'database', 'username', 'password',
            'charset', 'prefix', 'prefix_indexes', 'search_path', 'sslmode'];
        sort($keys);
        sort($allowed);
        if ($keys !== $allowed || $connection['charset'] !== 'utf8' || $connection['prefix'] !== '' ||
            $connection['prefix_indexes'] !== true || $connection['search_path'] !== 'public') {
            self::fail();
        }
        $config->set('database.connections', ['pgsql' => $connection]);
        foreach (['database.connections.pgsql.url', 'session.domain'] as $name) {
            if (! in_array($config->get($name), [null, ''], true)) {
                self::fail();
            }
        }
        foreach (['session.connection', 'queue.connections.database.connection',
            'cache.stores.database.connection', 'cache.stores.database.lock_connection'] as $name) {
            if (! in_array($config->get($name), [null, 'pgsql'], true)) {
                self::fail();
            }
        }
        if ($config->get('cache.stores.database.driver') !== 'database' ||
            $config->get('cache.stores.database.table') !== 'cache' ||
            ! in_array($config->get('cache.stores.database.lock_table'), [null, 'cache_locks'], true)) {
            self::fail();
        }
        foreach (['cache.stores.file.path' => 'storage/framework/cache/data',
            'cache.stores.file.lock_path'  => 'storage/framework/cache/data',
            'session.files'                => 'storage/framework/sessions', 'view.compiled' => 'storage/framework/views',
            'filesystems.disks.local.root' => 'storage/app/private', 'filesystems.disks.public.root' => 'storage/app/public'] as $name => $part) {
            if (self::path((string) $config->get($name)) !== self::path($this->file($part))) {
                self::fail();
            }
        }
        $config->set('apollo_runtime', $this->descriptor);
        $config->set('apollo.operator_id', $this->descriptor['operator_id']);
        $config->set('apollo.frontend_origin', $this->descriptor['trusted_origin']);
        $config->set('filesystems.links', []);
        try {
            // Resolve and verify the shared framework connection before any upstream
            // provider can inspect application tables. Never bind on first use.
            $app->register(DatabaseServiceProvider::class);
            $pdo = $app->make('db')->connection('pgsql')->getPdo();
            DatabaseBinding::assert($pdo, $this->descriptor);
            $this->guardLocalDelivery($app);
            $app->instance(VerifiedInstallation::class, new VerifiedInstallation(
                $this->descriptor['operator_id'], $this->descriptor['installation_id']));
            // Optional registration is read only by the separate owner procedure;
            // normal HTTP/queue boot never queries or provisions an owner.
            $app->instance(OwnerPolicyRegistry::class, new DatabaseOwnerPolicyRegistry($pdo, $this->descriptor));
        } catch (DatabaseBindingRejected $rejected) {
            // A reachable database that fails the installation binding is
            // distinguishable from an unreachable one; the message stays generic.
            throw $rejected;
        } catch (Throwable) {
            self::fail();
        }
    }

    private function file(string $part): string
    {
        return $this->descriptor['runtime_root'].DIRECTORY_SEPARATOR.str_replace('/', DIRECTORY_SEPARATOR, $part);
    }

    private function guardLocalDelivery(Application $app): void
    {
        $config = $app['config'];
        $port = $this->credentials['APOLLO_LOCAL_SMTP_PORT'] ?? null;
        $delivery = null;
        $smtp = null;
        if ($port !== null) {
            if (! preg_match('/\Ahttp:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\z/', $this->descriptor['trusted_origin'], $origin) ||
                (int) $origin[1] > 65535) {
                self::fail();
            }
            $delivery = ['origin' => $this->descriptor['trusted_origin'], 'smtp_host' => '127.0.0.1', 'smtp_port' => (int) $port];
            $smtp = ['transport' => 'smtp', 'scheme' => 'smtp', 'url' => null, 'host' => '127.0.0.1',
                'port'           => (int) $port, 'username' => null, 'password' => null, 'timeout' => 10,
                'local_domain'   => 'localhost', 'auto_tls' => false, 'require_tls' => false, 'verify_peer' => true];
        }
        if (! $app->make('config_loaded_from_cache')) {
            $config->set('apollo.local_delivery', $delivery);
            $config->set('mail.default', $delivery === null ? 'log' : 'smtp');
            if ($smtp !== null) {
                $config->set('mail.mailers.smtp', $smtp);
                $config->set('mail.from', ['address' => 'apollo@example.invalid', 'name' => 'Apollo']);
            }
        }
        if ($config->get('apollo.local_delivery') !== $delivery ||
            $config->get('mail.default') !== ($delivery === null ? 'log' : 'smtp') ||
            ($smtp !== null && ($config->get('mail.mailers.smtp') !== $smtp ||
                $config->get('mail.from') !== ['address' => 'apollo@example.invalid', 'name' => 'Apollo']))) {
            self::fail();
        }
    }

    private function directory(string $path): void
    {
        if (! is_dir($path) || is_link($path) || self::path((string) realpath($path)) !== self::path($path)) {
            self::fail();
        }
    }

    private static function regularFile(string $path): void
    {
        $info = @lstat($path);
        if (! is_array($info) || ! is_file($path) || is_link($path) || $info['nlink'] !== 1 ||
            self::path((string) realpath($path)) !== self::path($path)) {
            self::fail();
        }
    }

    public static function containsPath(string $haystack, string $needle): bool
    {
        $normalize = static fn (string $value): string => str_replace(['\\\\', '\\'], ['/', '/'], $value);
        $normalizedNeedle = rtrim($normalize($needle), '/');
        if ($normalizedNeedle === '') {
            return false;
        }
        $normalizedHaystack = $normalize($haystack);
        $flags = PHP_OS_FAMILY === 'Windows' ? 'i' : '';
        $utf8Pattern = '/(?<![\p{L}\p{N}._@+-])'.preg_quote($normalizedNeedle, '/').'(?![\p{L}\p{N}._@+-])/'.$flags.'u';
        $matched = preg_match($utf8Pattern, $normalizedHaystack);
        if ($matched === false && preg_last_error() === PREG_BAD_UTF8_ERROR) {
            $bytePattern = '/(?<![A-Za-z0-9._@+-])'.preg_quote($normalizedNeedle, '/').'(?![A-Za-z0-9._@+-])/'.$flags;
            $matched = preg_match($bytePattern, $normalizedHaystack);
        }

        return $matched !== 0;
    }

    private static function path(string $path): string
    {
        return PHP_OS_FAMILY === 'Windows'
            ? mb_strtolower(str_replace('/', '\\', $path), 'UTF-8')
            : $path;
    }

    private static function fail(): never
    {
        throw new RuntimeException('Deployment bootstrap unavailable.');
    }
}
