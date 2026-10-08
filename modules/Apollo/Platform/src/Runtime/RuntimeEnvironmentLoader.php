<?php

declare(strict_types=1);

namespace Apollo\Platform\Runtime;

use Illuminate\Contracts\Foundation\Application;
use Illuminate\Foundation\Bootstrap\LoadEnvironmentVariables;

final class RuntimeEnvironmentLoader extends LoadEnvironmentVariables
{
    public function bootstrap(Application $app): void
    {
        $app->make(RuntimeBootstrap::class)->loadEnvironment();
    }
}
