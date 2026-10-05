<?php

declare(strict_types=1);

use Apollo\Lab\Application\Zones;
use Apollo\Lab\Infrastructure\PostgresZoneRepository;
use Apollo\Lab\Interfaces\ZoneHttp;
use Illuminate\Database\Capsule\Manager;

if (getenv('APOLLO_LAB_ENABLED') !== '1' || getenv('APP_ENV') !== 'testing') {
    throw new RuntimeException('The laboratory requires explicit isolated testing mode.');
}

$root = dirname(__DIR__, 2);
$loader = require $root.'/apps/core/vendor/autoload.php';
$loader->addPsr4('Apollo\\Lab\\', $root.'/modules/Apollo/Lab/src');

// Reuse the pinned database adapter without booting unrelated upstream UI providers.
$capsule = new Manager;
$capsule->addConnection([
    'driver'      => 'pgsql', 'host' => getenv('DB_HOST'), 'port' => getenv('DB_PORT'),
    'database'    => getenv('DB_DATABASE'), 'username' => getenv('DB_USERNAME'),
    'password'    => getenv('DB_PASSWORD'), 'charset' => 'utf8', 'prefix' => '',
    'search_path' => 'public', 'sslmode' => 'prefer', 'timezone' => 'UTC',
]);
$database = $capsule->getConnection();

return new ZoneHttp(new Zones(new PostgresZoneRepository($database)), (string) getenv('APOLLO_LAB_ORIGIN'));
