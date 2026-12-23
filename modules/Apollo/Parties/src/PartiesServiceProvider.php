<?php

declare(strict_types=1);

namespace Apollo\Parties;

use Apollo\Parties\Application\PartnerDirectory;
use Apollo\Parties\Application\PartyStore;
use Apollo\Parties\Contracts\AgencyDirectory;
use Apollo\Parties\Contracts\SupplierDirectory;
use Apollo\Parties\Domain\PartyKind;
use Apollo\Parties\Infrastructure\AureusPartnerDirectory;
use Apollo\Parties\Infrastructure\PostgresAgencyDirectory;
use Apollo\Parties\Infrastructure\PostgresPartyStore;
use Apollo\Parties\Infrastructure\PostgresSupplierDirectory;
use Apollo\Parties\Interfaces\PartyController;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\ServiceProvider;

final class PartiesServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->bind(AureusPartnerDirectory::class, fn () => new AureusPartnerDirectory(DB::connection()));
        $this->app->bind(PartnerDirectory::class, AureusPartnerDirectory::class);
        $this->app->bind(AgencyDirectory::class, fn () => new PostgresAgencyDirectory(DB::connection(), $this->app->make(AureusPartnerDirectory::class)));
        $this->app->bind(SupplierDirectory::class, fn () => new PostgresSupplierDirectory(DB::connection(), $this->app->make(PartnerDirectory::class)));
        $this->app->bind(PartyStore::class, fn () => new PostgresPartyStore(DB::connection(), $this->app->make(AureusPartnerDirectory::class)));
    }

    public function boot(): void
    {
        $this->loadMigrationsFrom(dirname(__DIR__).'/database/migrations');
        foreach (PartyKind::cases() as $kind) {
            $path = $kind === PartyKind::Contact ? 'agencies/{agency}/contacts' : $kind->value;
            Route::middleware('apollo.session')->prefix('api/apollo/v1/parties/'.$path)->group(function () use ($kind): void {
                $constraints = ['id' => PartyController::UUID, 'agency' => PartyController::UUID];
                Route::get('/', [PartyController::class, 'index'])->where($constraints)->defaults('party_kind', $kind->value);
                Route::get('/{id}', [PartyController::class, 'show'])->where($constraints)->defaults('party_kind', $kind->value);
                Route::get('/{id}/history', [PartyController::class, 'history'])->where($constraints)->defaults('party_kind', $kind->value);
                Route::post('/', [PartyController::class, 'change'])->where($constraints)
                    ->middleware('throttle:apollo-business-write')->defaults('party_kind', $kind->value);
                Route::patch('/{id}', [PartyController::class, 'change'])->where($constraints)
                    ->middleware('throttle:apollo-business-write')->defaults('party_kind', $kind->value);
            });
        }
    }
}
