<?php

declare(strict_types=1);

namespace Apollo\Catalog;

use Apollo\Catalog\Application\CatalogStore;
use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Catalog\Domain\CatalogResource;
use Apollo\Catalog\Infrastructure\PostgresCatalogDirectory;
use Apollo\Catalog\Infrastructure\PostgresCatalogStore;
use Apollo\Catalog\Interfaces\CatalogController;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\ServiceProvider;

final class CatalogServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->bind(CatalogStore::class, fn (): PostgresCatalogStore => new PostgresCatalogStore(DB::connection()));
        $this->app->bind(CatalogDirectory::class, fn () => new PostgresCatalogDirectory(DB::connection()));
    }

    public function boot(): void
    {
        $this->loadMigrationsFrom(dirname(__DIR__).'/database/migrations');
        foreach (CatalogResource::cases() as $resource) {
            Route::middleware('apollo.session')->prefix('api/apollo/v1/catalog/'.$resource->value)->group(function () use ($resource): void {
                Route::get('/', [CatalogController::class, 'index'])->defaults('catalog_resource', $resource->value);
                Route::get('/{id}', [CatalogController::class, 'show'])->where('id', CatalogController::UUID)->defaults('catalog_resource', $resource->value);
                Route::get('/{id}/history', [CatalogController::class, 'history'])->where('id', CatalogController::UUID)->defaults('catalog_resource', $resource->value);
                Route::post('/', [CatalogController::class, 'create'])->middleware('throttle:apollo-business-write')->defaults('catalog_resource', $resource->value);
                Route::patch('/{id}', [CatalogController::class, 'revise'])->where('id', CatalogController::UUID)
                    ->middleware('throttle:apollo-business-write')->defaults('catalog_resource', $resource->value);
            });
        }
    }
}
