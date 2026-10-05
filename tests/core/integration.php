<?php

declare(strict_types=1);

use Apollo\Platform\PlatformServiceProvider;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

$app = require dirname(__DIR__, 2).'/apps/apollo/bootstrap.php';
$app->make(Kernel::class)->bootstrap();

function check(bool $condition, string $message): void
{
    if (! $condition) {
        throw new RuntimeException($message);
    }
}

check(str_starts_with((string) getenv('APOLLO_TEST_CONTAINER'), 'apollo-test-'), 'Use the isolated integration runner');
check(config('database.connections.pgsql.database') === 'apollo_test', 'Unexpected test database');
check($app->getProvider(PlatformServiceProvider::class) !== null, 'Apollo provider was not registered');
check(config('app.locale') === 'es', 'Spanish must be the initial locale');
check(app('translator')->getLocale() === 'es', 'Translator must use the initial Spanish locale');
check(config('app.timezone') === 'UTC', 'Persisted instants must use UTC');
check(date_default_timezone_get() === 'UTC', 'PHP runtime timezone must match persisted instants');
check(config('apollo.business_timezone') === 'America/Santo_Domingo', 'Business timezone mismatch');

foreach (['users', 'partners_partners', 'companies', 'accounts_account_moves', 'accounts_account_move_lines'] as $table) {
    check(Schema::hasTable($table), 'Missing upstream table: '.$table);
}

check(DB::connection()->getDriverName() === 'pgsql', 'Expected PostgreSQL');
check(Artisan::call('apollo:about') === 0, 'Apollo command failed');
$about = json_decode(Artisan::output(), true, flags: JSON_THROW_ON_ERROR);
check($about['application'] === 'Apollo', 'Unexpected application identity');
check(! array_key_exists('password', $about), 'Command must not expose credentials');

echo "Apollo provider and PostgreSQL integration passed\n";
