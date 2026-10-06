<?php

declare(strict_types=1);

use Illuminate\Contracts\Console\Kernel;

require __DIR__.'/support.php';
$app = require $root.'/apps/apollo/bootstrap.php';
$app->make(Kernel::class)->bootstrap();
check($app->configurationIsCached(), 'Configuration must really be cached');
check(env('APOLLO_OPERATOR_ID') === null, 'Operator must not be reloaded from dotenv');
check(config('apollo.operator_id') === 'operator-a', 'Operator must survive cached bootstrap');

echo "Apollo cached operator configuration verified\n";
