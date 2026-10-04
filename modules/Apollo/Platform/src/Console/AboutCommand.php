<?php

declare(strict_types=1);

namespace Apollo\Platform\Console;

use Illuminate\Console\Command;

final class AboutCommand extends Command
{
    protected $signature = 'apollo:about';

    protected $description = 'Mostrar la configuración base de Apollo sin exponer credenciales';

    public function handle(): int
    {
        $this->line(json_encode([
            'application'       => 'Apollo',
            'locale'            => config('app.locale'),
            'business_timezone' => config('apollo.business_timezone'),
            'storage_timezone'  => config('app.timezone'),
        ], JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES));

        return self::SUCCESS;
    }
}
