<?php

declare(strict_types=1);

namespace Apollo\Reservations;

use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Reservations\Application\ReservationStore;
use Apollo\Reservations\Contracts\ArrivalRouteSync;
use Apollo\Reservations\Contracts\ArrivalRouteSyncRequest;
use Apollo\Reservations\Contracts\OperationalRouteDirectory;
use Apollo\Reservations\Domain\ReservationText;
use Apollo\Reservations\Infrastructure\PostgresOperationalRouteDirectory;
use Apollo\Reservations\Infrastructure\PostgresReservationStore;
use Apollo\Reservations\Interfaces\ReservationController;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\ServiceProvider;

final class ReservationsServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->bind(ReservationStore::class, fn (): PostgresReservationStore => new PostgresReservationStore(DB::connection()));
        $this->app->bind(OperationalRouteDirectory::class, fn (): PostgresOperationalRouteDirectory => new PostgresOperationalRouteDirectory(
            DB::connection(),
            $this->app->make(CatalogDirectory::class),
        ));
        $this->app->bindIf(ArrivalRouteSync::class, fn (): ArrivalRouteSync => new class implements ArrivalRouteSync
        {
            public function syncRoute(ArrivalRouteSyncRequest $request): void {}
        });
    }

    public function boot(): void
    {
        $this->loadMigrationsFrom(dirname(__DIR__).'/database/migrations');
        Route::middleware('apollo.session')->prefix('api/apollo/v1/reservations')->group(function (): void {
            Route::get('/', [ReservationController::class, 'index']);
            Route::get('/representatives', [ReservationController::class, 'representatives']);
            Route::get('/{id}', [ReservationController::class, 'show'])->where('id', ReservationText::UUID);
            Route::get('/{id}/voucher', [ReservationController::class, 'voucher'])->where('id', ReservationText::UUID);
            Route::get('/{id}/history', [ReservationController::class, 'history'])->where('id', ReservationText::UUID);
            Route::post('/', [ReservationController::class, 'change'])->middleware('throttle:apollo-business-write');
            Route::patch('/{id}', [ReservationController::class, 'change'])->where('id', ReservationText::UUID)
                ->middleware('throttle:apollo-business-write');
        });
    }
}
