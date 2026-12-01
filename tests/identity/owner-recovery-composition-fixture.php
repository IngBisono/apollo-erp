<?php

declare(strict_types=1);

use Apollo\Platform\Contracts\OwnerPolicyRegistry;
use Apollo\Platform\Owner\LocalOwnerPolicy;
use Apollo\Platform\OwnerDelivery\OwnerRecoveryDelivery;
use Filament\Auth\MultiFactor\App\AppAuthentication;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Webkul\Security\Models\User;

$stage = 'guard';
function requireOwnerComposition(bool $condition): void
{
    if (! $condition) {
        throw new RuntimeException('Synthetic owner composition failed.');
    }
}
try {
    requireOwnerComposition(PHP_SAPI === 'cli' && (bool) preg_match('/^apollo-lifecycle-[a-f0-9-]{36}$/D', (string) getenv('APOLLO_OWNER_COMPOSITION_TEST')));
    $app = require dirname(__DIR__, 2).'/apps/apollo/bootstrap.php';
    $app->make(Kernel::class)->bootstrap();
    requireOwnerComposition(DB::getDriverName() === 'pgsql' && DB::getDatabaseName() === 'apollo_lifecycle');
    $input = json_decode(stream_get_contents(STDIN, 16385), true, 8, JSON_THROW_ON_ERROR);
    $action = $argv[1] ?? '';
    $target = fn () => User::query()->where('email', 'owner-composition@example.invalid')->sole();
    $stage = $action;
    if ($action === 'seed') {
        requireOwnerComposition(User::query()->count() === 0);
        $user = User::withoutEvents(fn () => User::query()->forceCreate(['name' => 'Synthetic owner',
            'email'                                                             => 'owner-composition@example.invalid', 'password' => Hash::make($input['password']), 'is_active' => true,
            'app_authentication_secret'                                         => AppAuthentication::make()->generateSecret(),
            'app_authentication_recovery_codes'                                 => [Hash::make('synthetic-old-recovery')], 'remember_token' => str_repeat('a', 60)]));
        DB::table('apollo_identity_memberships')->insert(['id' => $input['membership'], 'user_id' => $user->id,
            'operator_id'                                      => 'operator-lifecycle', 'profile' => 'administrator', 'package_version' => 1, 'active' => true,
            'starts_at'                                        => gmdate('c', time() - 60)]);
        DB::table('sessions')->insert(['id' => 'synthetic-owner-session', 'user_id' => $user->id,
            'payload'                       => base64_encode(serialize([])), 'last_activity' => time()]);
        $output = ['user_id' => (int) $user->id];
    } elseif ($action === 'extra-administrator') {
        requireOwnerComposition(User::query()->count() === 1);
        $extra = User::withoutEvents(fn () => User::query()->forceCreate(['name' => 'Synthetic second administrator',
            'email'                                                              => 'owner-extra@example.invalid', 'password' => Hash::make(bin2hex(random_bytes(32))), 'is_active' => true]));
        DB::table('apollo_identity_memberships')->insert(['id' => $input['membership'], 'user_id' => $extra->id,
            'operator_id'                                      => 'operator-lifecycle', 'profile' => 'administrator', 'package_version' => 1, 'active' => true,
            'starts_at'                                        => gmdate('c', time() - 60)]);
        $output = ['status' => 'extra_administrator_created'];
    } elseif ($action === 'snapshot') {
        $user = $target();
        $rows = [];
        foreach (['users', 'sessions', 'apollo_identity_memberships', 'apollo_identity_mfa_recovery_states',
            'apollo_identity_mfa_recovery_grants', 'apollo_identity_mfa_recovery_challenges', 'apollo_identity_security_events'] as $table) {
            $items = DB::table($table)->get()->all();
            usort($items, fn ($a, $b) => strcmp(json_encode($a, JSON_THROW_ON_ERROR), json_encode($b, JSON_THROW_ON_ERROR)));
            $rows[$table] = $items;
        }
        $output = ['digest' => hash('sha256', json_encode($rows, JSON_THROW_ON_ERROR)),
            'memberships'   => hash('sha256', json_encode($rows['apollo_identity_memberships'], JSON_THROW_ON_ERROR)),
            'password'      => hash('sha256', $user->password)];
    } elseif ($action === 'verify') {
        $user = $target();
        $stage = 'verify-policy';
        $policy = LocalOwnerPolicy::forHost($app->make(OwnerPolicyRegistry::class), $input['policy']);
        $registration = $policy->current()->registration;
        $stage = 'verify-delivery';
        $receipt = (new OwnerRecoveryDelivery($policy))->take($input['operation_id']);
        $stage = 'verify-grant';
        $grant = DB::table('apollo_identity_mfa_recovery_grants')->where('operation_id', $input['operation_id'])->sole();
        $state = DB::table('apollo_identity_mfa_recovery_states')->where('user_id', $user->id)->sole();
        requireOwnerComposition($receipt['user_id'] === $user->id && $receipt['revision'] === 1 && $state->revision === 1 && $state->pending);
        requireOwnerComposition(hash('sha256', $receipt['authorization_token']) === $grant->token_hash &&
            $grant->actor_kind === 'local_owner' && $grant->owner_principal_id === $registration->principalId &&
            $grant->owner_installation_id === $registration->installationId && $grant->owner_reference === $registration->ownerReference);
        $stage = 'verify-revocation';
        requireOwnerComposition($user->app_authentication_secret === null && $user->app_authentication_recovery_codes === null &&
            is_string($user->remember_token) && strlen($user->remember_token) === 60 && $user->remember_token !== str_repeat('a', 60) &&
            DB::table('sessions')->where('user_id', $user->id)->count() === 0);
        $stage = 'verify-password';
        requireOwnerComposition(hash('sha256', $user->password) === $input['password']);
        $output = ['status' => 'verified'];
    } else {
        throw new RuntimeException;
    }
    echo json_encode($output, JSON_THROW_ON_ERROR);
} catch (Throwable) {
    // This internal probe uses a finite failure envelope. Its Node controller
    // must reject it; no framework diagnostic or secret crosses that envelope.
    echo json_encode(['error' => 'synthetic_owner_probe_failed', 'stage' => $stage], JSON_THROW_ON_ERROR);
    exit(0);
}
