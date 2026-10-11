<?php

declare(strict_types=1);

namespace Apollo\Platform\Runtime;

use Filament\FilamentManager;
use Illuminate\Foundation\Application;
use RuntimeException;

final class RuntimeCanonicalAuth
{
    public static function attach(Application $app): void
    {
        // Canonical Partner hooks call Filament::auth even outside a UI panel.
        // Do not configure, register or boot a panel: those paths discover routes,
        // plugins and settings. This context only resolves the existing web guard.
        $panel = new RuntimeAuthPanel;
        $manager = $app->make('filament');
        if (! $manager instanceof FilamentManager) {
            throw new RuntimeException('Deployment bootstrap unavailable.');
        }
        $manager->setCurrentPanel($panel);
    }
}
