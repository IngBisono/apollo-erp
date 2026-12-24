<?php

declare(strict_types=1);

namespace Apollo\Rates;

use Apollo\Rates\Application\ExcursionRateStore;
use Apollo\Rates\Application\ResolveExcursionRates;
use Apollo\Rates\Application\ResolveTransferRates;
use Apollo\Rates\Application\TransferRateStore;
use Apollo\Rates\Contracts\ExcursionRateOptions;
use Apollo\Rates\Contracts\TransferRateOptions;
use Apollo\Rates\Domain\TransferTerms;
use Apollo\Rates\Infrastructure\PostgresExcursionRateStore;
use Apollo\Rates\Infrastructure\PostgresTransferRateStore;
use Apollo\Rates\Interfaces\ExcursionRateController;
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
        $this->app->bind(ExcursionRateStore::class, fn () => new PostgresExcursionRateStore(DB::connection()));
        $this->app->bind(ExcursionRateOptions::class, ResolveExcursionRates::class);
    }

    public function boot(): void
    {
        $this->loadMigrationsFrom(dirname(__DIR__).'/database/migrations');
        foreach (['transfers' => TransferRateController::class, 'excursions' => ExcursionRateController::class] as $kind => $controller) {
            Route::middleware('apollo.session')->prefix('api/apollo/v1/rates/'.$kind)->group(function () use ($controller): void {
                Route::get('/', [$controller, 'index']);
                Route::get('/options', [$controller, 'options']);
                Route::get('/{id}', [$controller, 'show'])->where('id', TransferTerms::UUID);
                Route::get('/{id}/history', [$controller, 'history'])->where('id', TransferTerms::UUID);
                Route::post('/', [$controller, 'change'])->middleware('throttle:apollo-business-write');
                Route::patch('/{id}', [$controller, 'change'])->where('id', TransferTerms::UUID)
                    ->middleware('throttle:apollo-business-write');
            });
        }
    }
}
