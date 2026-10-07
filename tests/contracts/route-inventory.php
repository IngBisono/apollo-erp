<?php

declare(strict_types=1);

use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\Route;

// Inspect registered routes, never users, sessions or business records.
$root = dirname(__DIR__, 2);
$app = require $root.'/apps/apollo/bootstrap.php';
$app->make(Kernel::class)->bootstrap();
$routes = [];
foreach (Route::getRoutes() as $route) {
    if (! str_starts_with($route->uri(), 'api/apollo/v1/')) {
        continue;
    }
    foreach ($route->methods() as $method) {
        if ($method !== 'HEAD') {
            $routes[] = strtolower($method).' /'.rtrim($route->uri(), '/');
        }
    }
}
sort($routes);
echo json_encode($routes, JSON_THROW_ON_ERROR);
