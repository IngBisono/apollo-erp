<?php

declare(strict_types=1);

namespace Apollo\Reservations;

use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Reservations\Application\ReservationCalendarStore;
use Apollo\Reservations\Application\ReservationStore;
use Apollo\Reservations\Console\SyncOperationsCommand;
use Apollo\Reservations\Contracts\OperationalRouteDirectory;
use Apollo\Reservations\Domain\ReservationClock;
use Apollo\Reservations\Domain\ReservationText;
use Apollo\Reservations\Infrastructure\PostgresOperationalRouteDirectory;
use Apollo\Reservations\Infrastructure\PostgresReservationCalendar;
use Apollo\Reservations\Infrastructure\PostgresReservationStore;
use Apollo\Reservations\Infrastructure\SystemReservationClock;
use Apollo\Reservations\Interfaces\ReservationController;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\ServiceProvider;

final class ReservationsServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->bindIf(ReservationClock::class, SystemReservationClock::class);
        $this->app->bind(ReservationStore::class, fn (): PostgresReservationStore => new PostgresReservationStore(DB::connection()));
        $this->app->bind(ReservationCalendarStore::class, fn (): PostgresReservationCalendar => new PostgresReservationCalendar(DB::connection()));
        $this->app->bind(OperationalRouteDirectory::class, fn (): PostgresOperationalRouteDirectory => new PostgresOperationalRouteDirectory(
            DB::connection(),
            $this->app->make(CatalogDirectory::class),
        ));
    }

    public function boot(): void
    {
        $this->loadMigrationsFrom(dirname(__DIR__).'/database/migrations');
        if ($this->app->runningInConsole()) {
            $this->commands([SyncOperationsCommand::class]);
        }
        Route::middleware('apollo.session')->prefix('api/apollo/v1/reservations')->group(function (): void {
            Route::get('/', [ReservationController::class, 'index']);
            Route::get('/representatives', [ReservationController::class, 'representatives']);
            Route::get('/calendar', [ReservationController::class, 'calendar']);
            Route::get('/calendar/{date}', [ReservationController::class, 'calendarDay'])->where('date', '[0-9]{4}-[0-9]{2}-[0-9]{2}');
            Route::get('/{id}', [ReservationController::class, 'show'])->where('id', ReservationText::UUID);
            Route::get('/{id}/voucher', [ReservationController::class, 'voucher'])->where('id', ReservationText::UUID);
            Route::get('/{id}/history', [ReservationController::class, 'history'])->where('id', ReservationText::UUID);
            Route::post('/', [ReservationController::class, 'change'])->middleware('throttle:apollo-business-write');
            Route::patch('/{id}', [ReservationController::class, 'change'])->where('id', ReservationText::UUID)
                ->middleware('throttle:apollo-business-write');
            foreach (['suspend', 'reactivate', 'cancel', 'restore'] as $action) {
                Route::post('/{id}/'.$action, [ReservationController::class, $action])->where('id', ReservationText::UUID)
                    ->middleware('throttle:apollo-business-write');
            }
        });
    }
}
