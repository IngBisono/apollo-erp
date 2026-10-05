<?php

declare(strict_types=1);
use Apollo\Platform\PlatformServiceProvider;

$root = dirname(__DIR__, 2);
$loader = require $root.'/apps/core/vendor/autoload.php';
$loader->addPsr4('Apollo\\Platform\\', $root.'/modules/Apollo/Platform/src');

$app = require $root.'/apps/core/bootstrap/app.php';
$app->register(PlatformServiceProvider::class);

return $app;
