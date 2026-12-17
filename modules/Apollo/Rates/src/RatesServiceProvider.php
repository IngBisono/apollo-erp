<?php

declare(strict_types=1);

namespace Apollo\Rates;

use Apollo\Rates\Application\ResolveTransferRates;
use Apollo\Rates\Application\TransferRateStore;
use Apollo\Rates\Contracts\TransferRateOptions;
use Apollo\Rates\Domain\TransferTerms;
use Apollo\Rates\Infrastructure\PostgresTransferRateStore;
use Apollo\Rates\Interfaces\TransferRateController;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\ServiceProvider;

final class RatesServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->bind(TransferRateStore::class, fn () => new PostgresTransferRateStore(DB::connection()));
        $this->app->bind(TransferRateOptions::class, ResolveTransferRates::class);
    }

    public function boot(): void
    {
        $this->loadMigrationsFrom(dirname(__DIR__).'/database/migrations');
        Route::middleware('apollo.session')->prefix('api/apollo/v1/rates/transfers')->group(function (): void {
            Route::get('/', [TransferRateController::class, 'index']);
            Route::get('/options', [TransferRateController::class, 'options']);
            Route::get('/{id}', [TransferRateController::class, 'show'])->where('id', TransferTerms::UUID);
            Route::get('/{id}/history', [TransferRateController::class, 'history'])->where('id', TransferTerms::UUID);
            Route::post('/', [TransferRateController::class, 'change'])->middleware('throttle:apollo-business-write');
            Route::patch('/{id}', [TransferRateController::class, 'change'])->where('id', TransferTerms::UUID)
                ->middleware('throttle:apollo-business-write');
        });
    }
}
