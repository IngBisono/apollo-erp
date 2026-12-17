<?php

declare(strict_types=1);

namespace Apollo\Identity;

use Apollo\Identity\Application\IdentityDirectory;
use Apollo\Identity\Application\MembershipAdministrationStore;
use Apollo\Identity\Application\MembershipQueryStore;
use Apollo\Identity\Application\MfaRecoveryActivation;
use Apollo\Identity\Application\MfaRecoveryChallengeFactory;
use Apollo\Identity\Application\MfaRecoveryCredentials;
use Apollo\Identity\Application\MfaRecoveryRevocation;
use Apollo\Identity\Application\MfaRecoveryStore;
use Apollo\Identity\Application\SecurityEventQueryStore;
use Apollo\Identity\Application\UserOnboardingStore;
use Apollo\Identity\Console\BootstrapAdministratorCommand;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Identity\Contracts\OperatorMembers;
use Apollo\Identity\Infrastructure\AureusIdentityDirectory;
use Apollo\Identity\Infrastructure\CanonicalMfaRecoveryActivation;
use Apollo\Identity\Infrastructure\CanonicalMfaRecoveryChallengeFactory;
use Apollo\Identity\Infrastructure\CanonicalMfaRecoveryCredentials;
use Apollo\Identity\Infrastructure\CanonicalMfaRecoveryRevocation;
use Apollo\Identity\Infrastructure\PasswordRecovery;
use Apollo\Identity\Infrastructure\PostgresMembershipAdministrationStore;
use Apollo\Identity\Infrastructure\PostgresMembershipQueryStore;
use Apollo\Identity\Infrastructure\PostgresMfaRecoveryStore;
use Apollo\Identity\Infrastructure\PostgresOperatorMembers;
use Apollo\Identity\Infrastructure\PostgresSecurityEventQueryStore;
use Apollo\Identity\Infrastructure\PostgresUserOnboardingStore;
use Apollo\Identity\Infrastructure\SessionAuthentication;
use Apollo\Identity\Interfaces\IdentityController;
use Apollo\Identity\Interfaces\MembershipAdministrationController;
use Apollo\Identity\Interfaces\MembershipQueriesController;
use Apollo\Identity\Interfaces\MfaEnrollmentController;
use Apollo\Identity\Interfaces\MfaRecoveryAdministrationController;
use Apollo\Identity\Interfaces\MfaRecoveryEnrollmentController;
use Apollo\Identity\Interfaces\PasswordRecoveryController;
use Apollo\Identity\Interfaces\RequireApolloSession;
use Apollo\Identity\Interfaces\SecurityEventQueriesController;
use Apollo\Identity\Interfaces\SessionBoundary;
use Apollo\Identity\Interfaces\SessionController;
use Apollo\Identity\Interfaces\SessionOperatorAccess;
use Apollo\Identity\Interfaces\UserOnboardingController;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\ServiceProvider;

final class IdentityServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->bind(OperatorAccess::class, SessionOperatorAccess::class);
        $this->app->bind(IdentityDirectory::class, fn (): AureusIdentityDirectory => new AureusIdentityDirectory(DB::connection()));
        $this->app->bind(ActorNames::class, fn (): AureusIdentityDirectory => new AureusIdentityDirectory(DB::connection()));
        $this->app->bind(OperatorMembers::class, fn (): PostgresOperatorMembers => new PostgresOperatorMembers(DB::connection()));
        $this->app->bind(MembershipAdministrationStore::class,
            fn (): PostgresMembershipAdministrationStore => new PostgresMembershipAdministrationStore(DB::connection()));
        $this->app->bind(MembershipQueryStore::class,
            fn (): PostgresMembershipQueryStore => new PostgresMembershipQueryStore(DB::connection()));
        $this->app->bind(MfaRecoveryStore::class,
            fn (): PostgresMfaRecoveryStore => new PostgresMfaRecoveryStore(DB::connection(), $this->app->make(MembershipAdministrationStore::class)));
        $this->app->bind(MfaRecoveryChallengeFactory::class,
            fn (): CanonicalMfaRecoveryChallengeFactory => new CanonicalMfaRecoveryChallengeFactory($this->app->make(SessionAuthentication::class), DB::connection()));
        $this->app->bind(MfaRecoveryActivation::class,
            fn (): CanonicalMfaRecoveryActivation => new CanonicalMfaRecoveryActivation($this->app->make(SessionAuthentication::class), DB::connection()));
        $this->app->bind(MfaRecoveryRevocation::class,
            fn (): CanonicalMfaRecoveryRevocation => new CanonicalMfaRecoveryRevocation(DB::connection()));
        // Request-scoped adapter must not retain one approver across requests.
        $this->app->bind(MfaRecoveryCredentials::class, fn (): CanonicalMfaRecoveryCredentials => new CanonicalMfaRecoveryCredentials($this->app->make(SessionAuthentication::class),
            $this->app->make('request'), DB::connection(), $this->app->make(MfaRecoveryRevocation::class)));
        $this->app->bind(SecurityEventQueryStore::class,
            fn (): PostgresSecurityEventQueryStore => new PostgresSecurityEventQueryStore(DB::connection()));
        $this->app->bind(UserOnboardingStore::class,
            fn (): PostgresUserOnboardingStore => new PostgresUserOnboardingStore(DB::connection(), $this->app->make(PasswordRecovery::class)));
    }

    public function boot(): void
    {
        $this->loadMigrationsFrom(dirname(__DIR__).'/database/migrations');
        // Apollo providers are composed before Laravel loads configuration.
        // Merge after it is loaded; mergeConfigFrom preserves a real cached value.
        $this->mergeConfigFrom(dirname(__DIR__).'/config/identity.php', 'apollo');
        if ($this->app->runningInConsole()) {
            $this->commands([BootstrapAdministratorCommand::class]);
        }

        RateLimiter::for('apollo-session', fn (Request $request) => Limit::perMinute(30)
            ->by(hash('sha256', (string) $request->server('REMOTE_ADDR'))));
        RateLimiter::for('apollo-business-write', fn (Request $request) => $request->user('web') === null
            ? Limit::perMinute(0)
            : Limit::perMinute(120)->by((string) $request->user('web')->getAuthIdentifier()));
        Route::middlewareGroup('apollo.session', [SessionBoundary::class, 'web', 'auth:web', RequireApolloSession::class]);
        Route::middleware([SessionBoundary::class, 'web'])->prefix('api/apollo/v1/session')->group(function (): void {
            Route::get('/', [SessionController::class, 'show']);
            Route::post('/login', [SessionController::class, 'login'])->middleware('throttle:apollo-session');
            Route::post('/mfa/enroll', [MfaEnrollmentController::class, 'start'])->middleware('throttle:apollo-session');
            Route::post('/mfa/confirm', [MfaEnrollmentController::class, 'confirm'])->middleware('throttle:apollo-session');
            Route::post('/mfa/recovery/start', [MfaRecoveryEnrollmentController::class, 'start'])->middleware('throttle:apollo-session');
            Route::post('/mfa/recovery/confirm', [MfaRecoveryEnrollmentController::class, 'confirm'])->middleware('throttle:apollo-session');
            Route::post('/password/request', [PasswordRecoveryController::class, 'request'])->middleware('throttle:apollo-session');
            Route::post('/password/reset', [PasswordRecoveryController::class, 'reset'])->middleware('throttle:apollo-session');
            Route::post('/logout', [SessionController::class, 'logout']);
            Route::post('/revoke-others', [SessionController::class, 'revokeOthers'])
                ->middleware([RequireApolloSession::class, 'throttle:apollo-session']);
        });
        // Still no production entry point; the isolated HTTP runner allowlists these routes only.
        Route::middleware('apollo.session')->prefix('api/apollo/v1/identity')->group(function (): void {
            Route::get('/', [IdentityController::class, 'show']);
            Route::get('/context', [IdentityController::class, 'context']);
            Route::get('/support', [IdentityController::class, 'showSupport']);
            Route::post('/support/memberships', [MembershipAdministrationController::class, 'createSupport'])->middleware('throttle:apollo-session');
            Route::patch('/support/memberships/{membership}', [MembershipAdministrationController::class, 'reviseSupport'])->middleware('throttle:apollo-session');
            Route::post('/support/users/invite', [UserOnboardingController::class, 'inviteSupport'])->middleware('throttle:apollo-session');
            Route::get('/support/memberships', [MembershipQueriesController::class, 'supportDirectory']);
            Route::get('/support/memberships/{membership}/history', [MembershipQueriesController::class, 'supportHistory']);
            Route::get('/areas/{area}', [IdentityController::class, 'area']);
            Route::post('/memberships', [MembershipAdministrationController::class, 'create'])->middleware('throttle:apollo-session');
            Route::get('/memberships', [MembershipQueriesController::class, 'directory']);
            Route::get('/security-events', [SecurityEventQueriesController::class, 'index']);
            Route::get('/memberships/{membership}/history', [MembershipQueriesController::class, 'history']);
            Route::post('/users/invite', [UserOnboardingController::class, 'invite'])->middleware('throttle:apollo-session');
            Route::get('/users/{user}/mfa-recovery', [MfaRecoveryAdministrationController::class, 'show']);
            Route::post('/mfa-recovery/authorizations', [MfaRecoveryAdministrationController::class, 'authorize'])->middleware('throttle:apollo-session');
            Route::patch('/memberships/{membership}', [MembershipAdministrationController::class, 'revise'])->middleware('throttle:apollo-session');
        });
    }
}
