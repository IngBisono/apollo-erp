<?php

declare(strict_types=1);

namespace Apollo\Operations;

use Apollo\Operations\Application\CommittedCosts;
use Apollo\Operations\Application\FleetStore;
use Apollo\Operations\Application\OperationStore;
use Apollo\Operations\Application\ResolveSupplierServices;
use Apollo\Operations\Application\ServiceCostStore;
use Apollo\Operations\Application\UnplannedServiceStore;
use Apollo\Operations\Contracts\SupplierServices;
use Apollo\Operations\Domain\OperationClock;
use Apollo\Operations\Domain\OperationText;
use Apollo\Operations\Infrastructure\PostgresFleetStore;
use Apollo\Operations\Infrastructure\PostgresOperationalStatusDirectory;
use Apollo\Operations\Infrastructure\PostgresOperationStore;
use Apollo\Operations\Infrastructure\PostgresRouteSync;
use Apollo\Operations\Infrastructure\PostgresServiceCostStore;
use Apollo\Operations\Infrastructure\PostgresUnplannedServiceStore;
use Apollo\Operations\Infrastructure\SystemOperationClock;
use Apollo\Operations\Interfaces\FleetController;
use Apollo\Operations\Interfaces\OperationsController;
use Apollo\Operations\Interfaces\UnplannedServicesController;
use Apollo\Reservations\Contracts\OperationalStatusDirectory;
use Apollo\Reservations\Contracts\RouteSync;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\ServiceProvider;

final class OperationsServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->bindIf(OperationClock::class, SystemOperationClock::class);
        $this->app->bind(OperationStore::class, fn (): PostgresOperationStore => new PostgresOperationStore(DB::connection(), $this->app->make(OperationClock::class)));
        $this->app->bind(FleetStore::class, fn (): PostgresFleetStore => new PostgresFleetStore(DB::connection(), $this->app->make(OperationClock::class)));
        $this->app->bind(UnplannedServiceStore::class, fn (): PostgresUnplannedServiceStore => new PostgresUnplannedServiceStore(DB::connection(), $this->app->make(OperationClock::class)));
        $this->app->bind(RouteSync::class, fn (): PostgresRouteSync => new PostgresRouteSync(DB::connection(), $this->app->make(CommittedCosts::class)));
        $this->app->bind(ServiceCostStore::class, fn (): PostgresServiceCostStore => new PostgresServiceCostStore(DB::connection()));
        $this->app->bind(SupplierServices::class, ResolveSupplierServices::class);
        $this->app->bind(OperationalStatusDirectory::class, fn (): PostgresOperationalStatusDirectory => new PostgresOperationalStatusDirectory(DB::connection()));
    }

    public function boot(): void
    {
        $this->loadMigrationsFrom(dirname(__DIR__).'/database/migrations');
        Route::middleware('apollo.session')->prefix('api/apollo/v1/operations')->group(function (): void {
            Route::get('/services', [OperationsController::class, 'index']);
            Route::get('/services/{id}', [OperationsController::class, 'show'])->where('id', OperationText::UUID);
            Route::get('/services/{id}/events', [OperationsController::class, 'events'])->where('id', OperationText::UUID);
            Route::get('/services/{id}/costs', [OperationsController::class, 'costs'])->where('id', OperationText::UUID);
            Route::get('/services/{id}/cost-options', [OperationsController::class, 'costOptions'])->where('id', OperationText::UUID);
            Route::post('/services/{id}/costs', [OperationsController::class, 'chooseCost'])
                ->where('id', OperationText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::get('/service-costs', [OperationsController::class, 'serviceCosts']);
            Route::get('/unplanned-services', [UnplannedServicesController::class, 'index']);
            Route::post('/unplanned-services', [UnplannedServicesController::class, 'register'])
                ->middleware('throttle:apollo-business-write');
            Route::get('/unplanned-services/{id}/regularization-events', [UnplannedServicesController::class, 'events'])->where('id', OperationText::UUID);
            Route::post('/unplanned-services/{id}/regularization', [UnplannedServicesController::class, 'regularize'])
                ->where('id', OperationText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::get('/suppliers', [OperationsController::class, 'suppliers']);
            foreach (['drivers' => 'driver', 'vehicles' => 'vehicle'] as $collection => $entry) {
                Route::get('/'.$collection, [FleetController::class, $collection]);
                Route::get('/'.$collection.'/{id}', [FleetController::class, $entry])->where('id', OperationText::UUID);
                Route::get('/'.$collection.'/{id}/history', [FleetController::class, $entry.'History'])->where('id', OperationText::UUID);
                Route::post('/'.$collection, [FleetController::class, 'change'.ucfirst($entry)])
                    ->middleware('throttle:apollo-business-write');
                Route::patch('/'.$collection.'/{id}', [FleetController::class, 'change'.ucfirst($entry)])
                    ->where('id', OperationText::UUID)
                    ->middleware('throttle:apollo-business-write');
            }
            Route::get('/missions/{id}/resources', [OperationsController::class, 'resources'])->where('id', OperationText::UUID);
            Route::post('/missions/{id}/assignment', [OperationsController::class, 'assign'])
                ->where('id', OperationText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::post('/missions/{id}/transitions', [OperationsController::class, 'transition'])
                ->where('id', OperationText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::post('/missions/{id}/route-review', [OperationsController::class, 'routeReview'])
                ->where('id', OperationText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::post('/missions/{id}/no-show', [OperationsController::class, 'noShow'])
                ->where('id', OperationText::UUID)
                ->middleware('throttle:apollo-business-write');
        });
    }
}
