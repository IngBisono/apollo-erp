<?php

declare(strict_types=1);

namespace Apollo\Identity;

use Apollo\Identity\Application\IdentityDirectory;
use Apollo\Identity\Infrastructure\AureusIdentityDirectory;
use Apollo\Identity\Interfaces\IdentityController;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\ServiceProvider;

final class IdentityServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->bind(IdentityDirectory::class, fn (): AureusIdentityDirectory => new AureusIdentityDirectory(DB::connection()));
    }

    public function boot(): void
    {
        $this->loadMigrationsFrom(dirname(__DIR__).'/database/migrations');
        // Apollo providers are composed before Laravel loads configuration.
        // Merge after it is loaded; mergeConfigFrom preserves a real cached value.
        $this->mergeConfigFrom(dirname(__DIR__).'/config/identity.php', 'apollo');

        // No public entry point is installed here; the authenticated contract is exercised through the kernel.
        Route::middleware(['web', 'auth:web'])->prefix('api/apollo/v1/identity')->group(function (): void {
            Route::get('/', [IdentityController::class, 'show']);
            Route::get('/context', [IdentityController::class, 'context']);
            Route::get('/areas/{area}', [IdentityController::class, 'area']);
        });
    }
}
