<?php

declare(strict_types=1);

namespace Apollo\Excursions;

use Apollo\Excursions\Application\ExcursionStore;
use Apollo\Excursions\Contracts\ExcursionDirectory;
use Apollo\Excursions\Domain\ExcursionText;
use Apollo\Excursions\Infrastructure\PostgresExcursionDirectory;
use Apollo\Excursions\Infrastructure\PostgresExcursionStore;
use Apollo\Excursions\Interfaces\ExcursionController;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\ServiceProvider;

final class ExcursionsServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->bind(ExcursionStore::class, fn (): PostgresExcursionStore => new PostgresExcursionStore(DB::connection()));
        $this->app->bind(ExcursionDirectory::class, fn (): PostgresExcursionDirectory => new PostgresExcursionDirectory(
            $this->app->make(ExcursionStore::class),
        ));
    }

    public function boot(): void
    {
        $this->loadMigrationsFrom(dirname(__DIR__).'/database/migrations');
        Route::middleware('apollo.session')->prefix('api/apollo/v1/excursions')->group(function (): void {
            Route::get('/', [ExcursionController::class, 'index']);
            Route::post('/', [ExcursionController::class, 'changeExcursion'])->middleware('throttle:apollo-business-write');
            Route::get('/{id}', [ExcursionController::class, 'show'])->where('id', ExcursionText::UUID);
            Route::patch('/{id}', [ExcursionController::class, 'changeExcursion'])
                ->where('id', ExcursionText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::get('/{id}/history', [ExcursionController::class, 'history'])->where('id', ExcursionText::UUID);
            Route::get('/{id}/availability', [ExcursionController::class, 'availability'])->where('id', ExcursionText::UUID);
            Route::get('/{id}/pickup', [ExcursionController::class, 'pickup'])->where('id', ExcursionText::UUID);
            Route::get('/{id}/pickups', [ExcursionController::class, 'listPickups'])->where('id', ExcursionText::UUID);
            Route::post('/{id}/pickups', [ExcursionController::class, 'changePickup'])
                ->where('id', ExcursionText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::get('/{id}/pickups/{pickup}', [ExcursionController::class, 'showPickup'])
                ->where(['id' => ExcursionText::UUID, 'pickup' => ExcursionText::UUID]);
            Route::patch('/{id}/pickups/{pickup}', [ExcursionController::class, 'changePickup'])
                ->where(['id' => ExcursionText::UUID, 'pickup' => ExcursionText::UUID])
                ->middleware('throttle:apollo-business-write');
            Route::get('/{id}/pickups/{pickup}/history', [ExcursionController::class, 'pickupHistory'])
                ->where(['id' => ExcursionText::UUID, 'pickup' => ExcursionText::UUID]);
        });
    }
}
