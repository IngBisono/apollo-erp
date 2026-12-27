<?php

declare(strict_types=1);

namespace Apollo\Rates;

use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Rates\Application\ExcursionRates;
use Apollo\Rates\Application\ExcursionRateStore;
use Apollo\Rates\Application\RateLedger;
use Apollo\Rates\Application\ResolveExcursionRates;
use Apollo\Rates\Application\ResolveSupplierCosts;
use Apollo\Rates\Application\ResolveTransferRates;
use Apollo\Rates\Application\SupplierExcursionRates;
use Apollo\Rates\Application\SupplierExcursionRateStore;
use Apollo\Rates\Application\SupplierTransferRates;
use Apollo\Rates\Application\SupplierTransferRateStore;
use Apollo\Rates\Application\TransferRates;
use Apollo\Rates\Application\TransferRateStore;
use Apollo\Rates\Contracts\ExcursionRateOptions;
use Apollo\Rates\Contracts\SupplierCosts;
use Apollo\Rates\Contracts\TransferRateOptions;
use Apollo\Rates\Domain\TransferTerms;
use Apollo\Rates\Infrastructure\PostgresExcursionRateStore;
use Apollo\Rates\Infrastructure\PostgresSupplierExcursionRateStore;
use Apollo\Rates\Infrastructure\PostgresSupplierTransferRateStore;
use Apollo\Rates\Infrastructure\PostgresTransferRateStore;
use Apollo\Rates\Interfaces\ExcursionRateController;
use Apollo\Rates\Interfaces\SupplierExcursionRateController;
use Apollo\Rates\Interfaces\SupplierTransferRateController;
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
        $this->app->bind(SupplierTransferRateStore::class, fn () => new PostgresSupplierTransferRateStore(DB::connection()));
        $this->app->bind(SupplierExcursionRateStore::class, fn () => new PostgresSupplierExcursionRateStore(DB::connection()));
        $this->app->bind(SupplierCosts::class, ResolveSupplierCosts::class);
        $this->app->when([TransferRates::class, ExcursionRates::class])->needs(RateLedger::class)
            ->give(fn (): RateLedger => RateLedger::forSales($this->app->make(OperatorAccess::class), $this->app->make(ActorNames::class)));
        $this->app->when([SupplierTransferRates::class, SupplierExcursionRates::class])->needs(RateLedger::class)
            ->give(fn (): RateLedger => RateLedger::forCosts($this->app->make(OperatorAccess::class), $this->app->make(ActorNames::class)));
    }

    public function boot(): void
    {
        $this->loadMigrationsFrom(dirname(__DIR__).'/database/migrations');
        foreach ([
            'transfers'           => TransferRateController::class,
            'excursions'          => ExcursionRateController::class,
            'supplier-transfers'  => SupplierTransferRateController::class,
            'supplier-excursions' => SupplierExcursionRateController::class,
        ] as $kind => $controller) {
            Route::middleware('apollo.session')->prefix('api/apollo/v1/rates/'.$kind)->group(function () use ($controller): void {
                Route::get('/', [$controller, 'index']);
                if (method_exists($controller, 'options')) {
                    Route::get('/options', [$controller, 'options']);
                }
                Route::get('/{id}', [$controller, 'show'])->where('id', TransferTerms::UUID);
                Route::get('/{id}/history', [$controller, 'history'])->where('id', TransferTerms::UUID);
                Route::post('/', [$controller, 'change'])->middleware('throttle:apollo-business-write');
                Route::patch('/{id}', [$controller, 'change'])->where('id', TransferTerms::UUID)
                    ->middleware('throttle:apollo-business-write');
            });
        }
    }
}
