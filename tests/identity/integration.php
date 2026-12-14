<?php

declare(strict_types=1);

use Apollo\Identity\Application\IdentityAccess;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\Capability;
use Apollo\Identity\Domain\ResourceScope;
use Apollo\Identity\Infrastructure\SessionAuthentication;
use Apollo\Identity\Interfaces\SessionBoundary;
use Filament\Auth\MultiFactor\App\AppAuthentication;
use Illuminate\Contracts\Http\Kernel;
use Illuminate\Cookie\CookieValuePrefix;
use Illuminate\Database\QueryException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Webkul\Security\Models\User;

require __DIR__.'/support.php';
$app = require $root.'/apps/apollo/bootstrap.php';
$app->instance('request', Request::create('/'));
$kernel = $app->make(Kernel::class);
$kernel->bootstrap();
set_exception_handler(function (Throwable $error): void {
    $site = $error->getTrace()[0] ?? [];
    fwrite(STDERR, 'Identity integration failed at '.basename($site['file'] ?? $error->getFile()).':'.($site['line'] ?? $error->getLine()).' ('.$error::class.")\n");
    exit(1);
});
check(str_starts_with((string) getenv('APOLLO_TEST_CONTAINER'), 'apollo-identity-'), 'Use the disposable identity runner');
check(DB::getDatabaseName() === 'apollo_identity_test' && DB::getDriverName() === 'pgsql', 'Unexpected database');
check(Schema::hasTable('apollo_identity_memberships'), 'Identity migration registered');
// Test-only routes exercise both thrown and already-rendered framework failures.
// They never belong to the provider or the allowlisted HTTP test router.
foreach (['throw', 'rendered'] as $failure) {
    Route::get('/apollo-boundary-control-'.$failure, function () use ($failure) {
        if ($failure === 'throw') {
            throw new RuntimeException('Synthetic private diagnostic');
        }

        return response()->json(['exception' => 'Synthetic private diagnostic'], 500);
    })->middleware(SessionBoundary::class);
    $request = Request::create('/apollo-boundary-control-'.$failure, server: ['HTTP_ACCEPT' => 'application/json']);
    $response = $kernel->handle($request);
    $kernel->terminate($request, $response);
    check($response->getStatusCode() === 500, 'Failure control must actually fail');
    check(json_decode($response->getContent(), true) === ['error' => ['code' => 'server_error']], 'Boundary redacts thrown and rendered failures');
    check($response->headers->get('Cache-Control') === 'no-store, private', 'Failure response remains private');
}
if (getenv('APOLLO_TEST_CACHED_CONFIG') === '1') {
    check($app->configurationIsCached(), 'Configuration cache must really be loaded');
    check(env('APOLLO_OPERATOR_ID') === null, 'Cached request must not rely on environment operator');
    check(config('apollo.operator_id') === 'operator-a', 'Cached operator context must survive bootstrap');
}

$now = new DateTimeImmutable;
$ids = [];
function user(): User
{
    return User::withoutEvents(fn (): User => User::query()->forceCreate([
        'name'                      => 'Synthetic user', 'email' => Str::uuid().'@example.invalid',
        'password'                  => bin2hex(random_bytes(24)), 'is_active' => true,
        'app_authentication_secret' => AppAuthentication::make()->generateSecret(),
    ]));
}
function membership(User $user, string $profile, array $overrides = []): string
{
    $id = (string) Str::uuid();
    DB::table('apollo_identity_memberships')->insert(array_replace([
        'id'              => $id, 'user_id' => $user->id, 'operator_id' => 'operator-a', 'profile' => $profile,
        'package_version' => 1, 'active' => true, 'starts_at' => gmdate('Y-m-d H:i:s', time() - 60),
    ], $overrides));

    return $id;
}
function identityResponse(Kernel $kernel, string $path, ?User $user, ?string $membershipId = null, array $headers = [], string $method = 'GET', array $body = []): array
{
    Auth::forgetGuards();
    if ($user !== null) {
        Auth::guard('web')->setUser($user);
    }
    $request = Request::create('/api/apollo/v1/identity'.$path, $method, $body, [], [], array_replace([
        'HTTP_ACCEPT' => 'application/json', 'HTTP_X_APOLLO_MEMBERSHIP' => $membershipId,
    ], $headers));
    $request->setUserResolver(fn (?string $guard = null) => Auth::guard($guard)->user());
    if ($user !== null && is_string(config('apollo.operator_id'))) {
        // These matrix tests simulate a completed authentication, not credentials.
        // The independent session suite tests login, MFA and real cookies over HTTP.
        $session = app('session')->driver();
        $session->setId(Str::random(40));
        $session->start();
        $request->setLaravelSession($session);
        $authentication = app(SessionAuthentication::class);
        $authentication->stamp($request, true, $authentication->fingerprint($user));
        $session->save();
        $name = config('session.cookie');
        $request->cookies->set($name, app('encrypter')->encrypt(CookieValuePrefix::create($name, app('encrypter')->getKey()).$session->getId(), false));
    }
    $result = $kernel->handle($request);
    $kernel->terminate($request, $result);

    return [$result->getStatusCode(), json_decode($result->getContent(), true, flags: JSON_THROW_ON_ERROR), $result];
}

[$status] = identityResponse($kernel, '', null);
check($status === 401, 'Unauthenticated HTTP access rejected');
require __DIR__.'/bootstrap-integration.php';
$areas = ['reservations', 'operations', 'sales', 'finance', 'administration'];
foreach (['administrator', 'reservations', 'operations', 'sales', 'finance'] as $profile) {
    $user = user();
    $id = membership($user, $profile);
    $ids[$profile] = [$user, $id];
    [$status, $json, $result] = identityResponse($kernel, '', $user);
    check($status === 200 && count($json['data']['memberships']) === 1, 'Identity projection available');
    check($result->headers->get('Cache-Control') === 'no-store, private', 'Identity is never cached');
    check(! str_contains($result->getContent(), '@example.invalid') && ! str_contains($result->getContent(), 'password'), 'Identity DTO excludes private account fields');
    foreach ($areas as $area) {
        [$status] = identityResponse($kernel, '/areas/'.$area, $user, $id);
        check($status === ($profile === 'administrator' || $profile === $area ? 200 : 403), 'HTTP role boundary '.$profile.' / '.$area);
    }
    [$status] = identityResponse($kernel, '/context', $user);
    check($status === 403, 'Explicit membership required');
    [$status] = identityResponse($kernel, '/context', $user, str_repeat('-', 36));
    check($status === 403, 'Malformed UUID fails safely before SQL');
    [$status] = identityResponse($kernel, '/context', $user, $id, ['HTTP_X_APOLLO_OPERATOR' => 'operator-b']);
    check($status === 200, 'Untrusted operator header does not override server context');
    [$status, $context] = identityResponse($kernel, '/context', $user, $id);
    check($status === 200 && $context['data']['scope']['operator_id'] === 'operator-a', 'Deployment operator is authoritative');
}
[$admin, $adminId] = $ids['administrator'];
[$sales, $salesId] = $ids['sales'];
// Positive control: even a global framework allow cannot grant Apollo finance to Sales.
Gate::before(fn (): bool => true);
check(Gate::forUser($sales)->allows('finance.view'), 'Framework bypass control must actually allow');
[$status] = identityResponse($kernel, '/areas/finance', $sales, $salesId);
check($status === 403, 'Apollo authorization does not inherit a global Gate bypass');
[$status] = identityResponse($kernel, '/context', $sales, $adminId);
check($status === 403, 'Another user membership is inaccessible');
$otherOperatorId = membership($admin, 'administrator', ['operator_id' => 'operator-b']);
[$status] = identityResponse($kernel, '/context', $admin, $otherOperatorId);
check($status === 403, 'Administrator cannot cross operator');
[$status, $json] = identityResponse($kernel, '', $admin);
check(count($json['data']['memberships']) === 1, 'Other operator membership not disclosed');
$access = $app->make(IdentityAccess::class);
fails(fn () => $access->authorize($sales->id, 'operator-a', $salesId, Capability::SalesQuote,
    new ResourceScope('operator-a', null, $admin->id), $now), AccessDenied::class);
$access->authorize($sales->id, 'operator-a', $salesId, Capability::SalesQuote,
    new ResourceScope('operator-a', null, $sales->id), $now);
$access->authorize($admin->id, 'operator-a', $adminId, Capability::ManagerApprove, new ResourceScope('operator-a'), $now);
fails(fn () => $access->authorize($sales->id, 'operator-a', $salesId, Capability::ManagerApprove, new ResourceScope('operator-a'), $now), AccessDenied::class);
$branchMembership = membership($admin, 'administrator', ['branch_id' => 'branch-a']);
fails(fn () => $access->authorize($admin->id, 'operator-a', $branchMembership, Capability::FinanceView,
    new ResourceScope('operator-a'), $now), AccessDenied::class);
fails(fn () => $access->authorize($admin->id, 'operator-a', $branchMembership, Capability::FinanceView,
    new ResourceScope('operator-a', 'branch-b'), $now), AccessDenied::class);
$access->authorize($admin->id, 'operator-a', $branchMembership, Capability::FinanceView,
    new ResourceScope('operator-a', 'branch-a'), $now);

foreach ([['active' => false], ['package_version'                                                      => 99], ['profile' => 'super_admin'],
    ['starts_at'                                  => gmdate('Y-m-d H:i:s', time() + 3600)], ['ends_at' => gmdate('Y-m-d H:i:s', time() - 1)]] as $override) {
    $id = membership($admin, 'administrator', $override);
    [$status] = identityResponse($kernel, '/context', $admin, $id);
    check($status === 403, 'Inactive, unknown or out-of-window membership denied');
}
DB::table('apollo_identity_memberships')->where('id', $adminId)->update(['active' => false]);
[$status] = identityResponse($kernel, '/context', $admin, $adminId);
check($status === 403, 'Revocation takes effect on next request without cached capabilities');
DB::table('apollo_identity_memberships')->where('id', $adminId)->update(['active' => true]);
DB::table('users')->where('id', $admin->id)->update(['is_active' => false]);
[$status] = identityResponse($kernel, '/context', $admin, $adminId);
check($status === 401, 'Disabled identity invalidates an authenticated session');
DB::table('users')->where('id', $admin->id)->update(['is_active' => true, 'deleted_at' => gmdate('Y-m-d H:i:s')]);
[$status] = identityResponse($kernel, '/context', $admin, $adminId);
check($status === 401, 'Deleted canonical identity invalidates the session');
DB::table('users')->where('id', $admin->id)->update(['deleted_at' => null]);
[$status] = identityResponse($kernel, '/areas/unknown', $admin, $adminId);
check($status === 404, 'Unknown area not routable');
$originalOperator = config('apollo.operator_id');
config(['apollo.operator_id' => null]);
[$status] = identityResponse($kernel, '', $admin);
check($status === 401, 'Missing server context fails closed');
config(['apollo.operator_id' => $originalOperator]);
fails(fn () => DB::table('users')->where('id', $admin->id)->delete(), QueryException::class);
require __DIR__.'/administration-integration.php';
require __DIR__.'/queries-integration.php';
require __DIR__.'/onboarding-integration.php';
require __DIR__.'/temporary-support-integration.php';
require __DIR__.'/security-events-integration.php';
try {
    require __DIR__.'/mfa-recovery-integration.php';
    require __DIR__.'/owner-mfa-recovery-integration.php';
} catch (Throwable $error) {
    // Finite fixture diagnostics: never expose SQL, connection details or grants.
    echo 'MFA persistence fixture failed: '.$error::class.' at '.$recoveryStage.PHP_EOL;
    if ($error::class === RuntimeException::class &&
        (preg_match('/^(?:Unexpected|Expected) failure: [A-Za-z\\\\]+$/D', $error->getMessage()) ||
            $error->getMessage() === 'Failure leaves no recovery epoch or receipt')) {
        echo $error->getMessage().PHP_EOL;
    }
    throw $error;
}
$before = DB::table('users')->count();
$ownerActorMigration = require $root.'/modules/Apollo/Identity/database/migrations/2026_10_14_000001_add_owner_mfa_recovery_actor.php';
$supportMigration = require $root.'/modules/Apollo/Identity/database/migrations/2026_10_27_000001_add_temporary_support_ticket.php';
$supportMigration->down();
check(! Schema::hasColumn('apollo_identity_memberships', 'support_ticket'), 'Support schema rollback completed');
$ownerActorMigration->down();
check(! Schema::hasColumn('apollo_identity_mfa_recovery_grants', 'actor_kind') && DB::table('users')->count() === $before, 'Owner actor rollback without owner history preserves canonical accounts');
$attemptBudgetMigration = require $root.'/modules/Apollo/Identity/database/migrations/2026_10_12_000002_add_mfa_recovery_attempt_budget.php';
$attemptBudgetMigration->down();
check(! Schema::hasColumn('apollo_identity_mfa_recovery_challenges', 'attempts') && DB::table('users')->count() === $before, 'Attempt budget rollback preserves accounts and challenge metadata');
$challengeMigration = require $root.'/modules/Apollo/Identity/database/migrations/2026_10_12_000001_create_mfa_recovery_challenges.php';
$challengeMigration->down();
check(! Schema::hasTable('apollo_identity_mfa_recovery_challenges') && DB::table('users')->count() === $before, 'Challenge rollback preserves canonical users');
$recoveryMigration = require $root.'/modules/Apollo/Identity/database/migrations/2026_10_11_000001_create_mfa_recovery_persistence.php';
$recoveryMigration->down();
check(! Schema::hasTable('apollo_identity_mfa_recovery_states') && ! Schema::hasTable('apollo_identity_mfa_recovery_grants') && DB::table('users')->count() === $before, 'Recovery migration rollback preserves canonical users');
$onboardingMigration = require $root.'/modules/Apollo/Identity/database/migrations/2026_10_07_000001_add_onboarding_command_identity.php';
$onboardingMigration->down();
check(! Schema::hasColumn('apollo_identity_membership_changes', 'command_type') && DB::table('users')->count() === $before, 'Onboarding rollback preserves canonical users');
$administrationMigration = require $root.'/modules/Apollo/Identity/database/migrations/2026_10_06_000002_add_membership_administration.php';
$administrationMigration->down();
check(! Schema::hasTable('apollo_identity_membership_changes') && DB::table('users')->count() === $before, 'Administration rollback preserves canonical users');
$auditMigration = require $root.'/modules/Apollo/Identity/database/migrations/2026_10_06_000001_create_identity_security_events.php';
$auditMigration->down();
check(! Schema::hasTable('apollo_identity_security_events') && DB::table('users')->count() === $before, 'Audit rollback preserves canonical users');
$auditMigration->up();
check(Schema::hasTable('apollo_identity_security_events'), 'Audit migration can be reapplied');
$eventIndexMigration->up();
$migration = require $root.'/modules/Apollo/Identity/database/migrations/2026_10_05_000001_create_apollo_identity_memberships.php';
$migration->down();
check(! Schema::hasTable('apollo_identity_memberships') && DB::table('users')->count() === $before, 'Rollback preserves canonical users');
$migration->up();
check(Schema::hasTable('apollo_identity_memberships'), 'Migration can be reapplied');
$administrationMigration->up();
$onboardingMigration->up();
check(Schema::hasColumn('apollo_identity_membership_changes', 'command_type'), 'Onboarding migration can be reapplied');
check(Schema::hasColumn('apollo_identity_memberships', 'revision'), 'Administration migration can be reapplied');
$recoveryMigration->up();
check(Schema::hasTable('apollo_identity_mfa_recovery_states') && Schema::hasTable('apollo_identity_mfa_recovery_grants'), 'Recovery migration can be reapplied');
$challengeMigration->up();
check(Schema::hasTable('apollo_identity_mfa_recovery_challenges'), 'Challenge migration can be reapplied after its grant dependency');
$attemptBudgetMigration->up();
check(Schema::hasColumn('apollo_identity_mfa_recovery_challenges', 'attempts'), 'Attempt budget migration can be reapplied');
$ownerActorMigration->up();
check(Schema::hasColumn('apollo_identity_mfa_recovery_grants', 'actor_kind'), 'Owner actor migration can be reapplied');
$supportMigration->up();
check(Schema::hasColumn('apollo_identity_memberships', 'support_ticket'), 'Support migration can be reapplied');

echo "Apollo identity PostgreSQL and HTTP permissions verified\n";
