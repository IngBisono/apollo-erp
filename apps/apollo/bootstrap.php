<?php

declare(strict_types=1);
use Apollo\Catalog\CatalogServiceProvider;
use Apollo\Excursions\ExcursionsServiceProvider;
use Apollo\Finance\FinanceServiceProvider;
use Apollo\Identity\IdentityServiceProvider;
use Apollo\Operations\OperationsServiceProvider;
use Apollo\Parties\PartiesServiceProvider;
use Apollo\Platform\PlatformServiceProvider;
use Apollo\Platform\Runtime\RuntimeBootstrap;
use Apollo\Rates\RatesServiceProvider;
use Apollo\Reservations\ReservationsServiceProvider;

$root = dirname(__DIR__, 2);
$loader = require $root.'/apps/core/vendor/autoload.php';
$loader->addPsr4('Apollo\\Platform\\', $root.'/modules/Apollo/Platform/src');
$loader->addPsr4('Apollo\\Identity\\', $root.'/modules/Apollo/Identity/src');
$loader->addPsr4('Apollo\\Catalog\\', $root.'/modules/Apollo/Catalog/src');
$loader->addPsr4('Apollo\\Excursions\\', $root.'/modules/Apollo/Excursions/src');
$loader->addPsr4('Apollo\\Parties\\', $root.'/modules/Apollo/Parties/src');
$loader->addPsr4('Apollo\\Rates\\', $root.'/modules/Apollo/Rates/src');
$loader->addPsr4('Apollo\\Reservations\\', $root.'/modules/Apollo/Reservations/src');
$loader->addPsr4('Apollo\\Operations\\', $root.'/modules/Apollo/Operations/src');
$loader->addPsr4('Apollo\\Finance\\', $root.'/modules/Apollo/Finance/src');

$app = require $root.'/apps/core/bootstrap/app.php';
$runtime = getenv('APOLLO_RUNTIME_CONTEXT');
if ($runtime !== false) {
    RuntimeBootstrap::attach($app, $runtime);
}
$app->register(PlatformServiceProvider::class);
$app->register(IdentityServiceProvider::class);
$app->register(CatalogServiceProvider::class);
$app->register(ExcursionsServiceProvider::class);
$app->register(PartiesServiceProvider::class);
$app->register(RatesServiceProvider::class);
$app->register(ReservationsServiceProvider::class);
$app->register(OperationsServiceProvider::class);
$app->register(FinanceServiceProvider::class);

return $app;
