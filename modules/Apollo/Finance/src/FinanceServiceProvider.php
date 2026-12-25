<?php

declare(strict_types=1);

namespace Apollo\Finance;

use Apollo\Finance\Application\EntryStore;
use Apollo\Finance\Application\ExchangeRateStore;
use Apollo\Finance\Application\Ledger;
use Apollo\Finance\Application\OperationLog;
use Apollo\Finance\Console\ProvisionLedgerCommand;
use Apollo\Finance\Domain\FinanceText;
use Apollo\Finance\Infrastructure\Aureus\AureusCatalogWriter;
use Apollo\Finance\Infrastructure\Aureus\AureusLedger;
use Apollo\Finance\Infrastructure\Aureus\AureusMigrations;
use Apollo\Finance\Infrastructure\PostgresEntryStore;
use Apollo\Finance\Infrastructure\PostgresExchangeRateStore;
use Apollo\Finance\Infrastructure\PostgresOperationLog;
use Apollo\Finance\Interfaces\EntryController;
use Apollo\Finance\Interfaces\ExchangeRateController;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\ServiceProvider;
use Webkul\Account\AccountManager;

final class FinanceServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->bind(OperationLog::class, fn () => new PostgresOperationLog(DB::connection()));
        $this->app->bind(ExchangeRateStore::class, fn () => new PostgresExchangeRateStore(DB::connection()));
        $this->app->bind(EntryStore::class, fn () => new PostgresEntryStore(DB::connection()));
        $this->app->bind(Ledger::class, fn () => new AureusLedger(DB::connection(), $this->app->make(AccountManager::class)));
        $this->app->bind(AureusCatalogWriter::class, fn () => new AureusCatalogWriter(DB::connection()));
    }

    public function boot(): void
    {
        // Apollo registers its providers before the configuration is loaded.
        $this->mergeConfigFrom(dirname(__DIR__).'/config/finance.php', 'apollo-finance');
        $this->loadMigrationsFrom([...AureusMigrations::files(base_path()), dirname(__DIR__).'/database/migrations']);
        $this->commands([ProvisionLedgerCommand::class]);
        Route::middleware('apollo.session')->prefix('api/apollo/v1/finance')->group(function (): void {
            Route::get('/exchange-rates', [ExchangeRateController::class, 'index']);
            Route::get('/exchange-rates/{id}', [ExchangeRateController::class, 'show'])->where('id', FinanceText::UUID);
            Route::get('/exchange-rates/{id}/history', [ExchangeRateController::class, 'history'])->where('id', FinanceText::UUID);
            Route::post('/exchange-rates', [ExchangeRateController::class, 'propose'])->middleware('throttle:apollo-business-write');
            Route::patch('/exchange-rates/{id}', [ExchangeRateController::class, 'revise'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::post('/exchange-rates/{id}/approval', [ExchangeRateController::class, 'approve'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::get('/entries', [EntryController::class, 'index']);
            Route::get('/entries/{id}', [EntryController::class, 'show'])->where('id', FinanceText::UUID);
        });
    }
}
