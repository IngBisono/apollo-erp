<?php

declare(strict_types=1);

namespace Apollo\Reservations;

use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Parties\Contracts\AgencyDirectory;
use Apollo\Platform\Documents\PdfPrinter;
use Apollo\Reservations\Application\ReservationCalendarStore;
use Apollo\Reservations\Application\ReservationStore;
use Apollo\Reservations\Application\VoucherDefaults;
use Apollo\Reservations\Application\VoucherIssueStore;
use Apollo\Reservations\Application\VoucherLogos;
use Apollo\Reservations\Application\VoucherRenderer;
use Apollo\Reservations\Application\VoucherSettings;
use Apollo\Reservations\Application\VoucherSettingsStore;
use Apollo\Reservations\Contracts\BillableServices;
use Apollo\Reservations\Contracts\CompanyDetails;
use Apollo\Reservations\Contracts\OperationalRouteDirectory;
use Apollo\Reservations\Contracts\OperationalStatusDirectory;
use Apollo\Reservations\Domain\ReservationClock;
use Apollo\Reservations\Domain\ReservationText;
use Apollo\Reservations\Infrastructure\ConfiguredVoucherDefaults;
use Apollo\Reservations\Infrastructure\DompdfVoucherRenderer;
use Apollo\Reservations\Infrastructure\GdVoucherLogos;
use Apollo\Reservations\Infrastructure\PostgresBillableServices;
use Apollo\Reservations\Infrastructure\PostgresOperationalRouteDirectory;
use Apollo\Reservations\Infrastructure\PostgresReservationCalendar;
use Apollo\Reservations\Infrastructure\PostgresReservationStore;
use Apollo\Reservations\Infrastructure\PostgresVoucherIssueStore;
use Apollo\Reservations\Infrastructure\PostgresVoucherSettingsStore;
use Apollo\Reservations\Infrastructure\SystemReservationClock;
use Apollo\Reservations\Interfaces\ReservationController;
use Apollo\Reservations\Interfaces\VoucherSettingsController;
use Illuminate\Contracts\Config\Repository;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\ServiceProvider;

final class ReservationsServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->bind(VoucherIssueStore::class, fn (): PostgresVoucherIssueStore => new PostgresVoucherIssueStore(DB::connection()));
        $this->app->bind(VoucherSettingsStore::class, fn (): PostgresVoucherSettingsStore => new PostgresVoucherSettingsStore(DB::connection()));
        $this->app->bind(CompanyDetails::class, VoucherSettings::class);
        $this->app->bind(VoucherLogos::class, GdVoucherLogos::class);
        $this->app->bind(VoucherDefaults::class, fn (): ConfiguredVoucherDefaults => new ConfiguredVoucherDefaults(
            $this->app->make(Repository::class)->get('apollo_voucher'),
            $this->app->make(VoucherLogos::class),
        ));
        $this->app->bind(VoucherRenderer::class, fn (): DompdfVoucherRenderer => new DompdfVoucherRenderer(new PdfPrinter($this->app->storagePath('framework/cache'))));
        $this->app->bindIf(ReservationClock::class, SystemReservationClock::class);
        $this->app->bind(ReservationStore::class, fn (): PostgresReservationStore => new PostgresReservationStore(DB::connection()));
        $this->app->bind(ReservationCalendarStore::class, fn (): PostgresReservationCalendar => new PostgresReservationCalendar(DB::connection()));
        $this->app->bind(OperationalRouteDirectory::class, fn (): PostgresOperationalRouteDirectory => new PostgresOperationalRouteDirectory(
            DB::connection(),
            $this->app->make(CatalogDirectory::class),
        ));
        $this->app->bind(BillableServices::class, fn (): PostgresBillableServices => new PostgresBillableServices(
            DB::connection(),
            $this->app->make(CatalogDirectory::class),
            $this->app->make(AgencyDirectory::class),
            $this->app->make(OperationalStatusDirectory::class),
        ));
    }

    public function boot(): void
    {
        // The application registers its modules before loading its configuration, so this waits until boot.
        $this->mergeConfigFrom(dirname(__DIR__).'/config/voucher.php', 'apollo_voucher');
        $this->loadMigrationsFrom(dirname(__DIR__).'/database/migrations');
        Route::middleware('apollo.session')->prefix('api/apollo/v1/reservations')->group(function (): void {
            Route::get('/', [ReservationController::class, 'index']);
            Route::get('/representatives', [ReservationController::class, 'representatives']);
            Route::get('/calendar', [ReservationController::class, 'calendar']);
            Route::get('/calendar/{date}', [ReservationController::class, 'calendarDay'])->where('date', '[0-9]{4}-[0-9]{2}-[0-9]{2}');
            Route::get('/voucher-settings', [VoucherSettingsController::class, 'show']);
            Route::post('/voucher-settings', [VoucherSettingsController::class, 'save'])->middleware('throttle:apollo-business-write');
            Route::get('/voucher-settings/history', [VoucherSettingsController::class, 'history']);
            Route::get('/{id}', [ReservationController::class, 'show'])->where('id', ReservationText::UUID);
            Route::get('/{id}/operational-status', [ReservationController::class, 'operationalStatus'])->where('id', ReservationText::UUID);
            Route::get('/{id}/voucher', [ReservationController::class, 'voucher'])->where('id', ReservationText::UUID);
            Route::post('/{id}/voucher/issues', [ReservationController::class, 'issueVoucher'])->where('id', ReservationText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::get('/{id}/voucher/issues/{issue}/pdf', [ReservationController::class, 'downloadVoucher'])
                ->where(['id' => ReservationText::UUID, 'issue' => ReservationText::UUID]);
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
