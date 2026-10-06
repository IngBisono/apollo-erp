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
        $this->app['config']->set('apollo.operator_id', env('APOLLO_OPERATOR_ID'));

        // No public entry point is installed here; the authenticated contract is exercised through the kernel.
        Route::middleware(['web', 'auth:web'])->prefix('api/apollo/v1/identity')->group(function (): void {
            Route::get('/', [IdentityController::class, 'show']);
            Route::get('/context', [IdentityController::class, 'context']);
            Route::get('/areas/{area}', [IdentityController::class, 'area']);
        });
    }
}
