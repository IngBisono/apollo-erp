<?php

declare(strict_types=1);

use Filament\Auth\MultiFactor\App\AppAuthentication;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Webkul\Security\Models\User;

require __DIR__.'/support.php';
$app = require $root.'/apps/apollo/bootstrap.php';
$app->make(Kernel::class)->bootstrap();
check(str_starts_with((string) getenv('APOLLO_TEST_CONTAINER'), 'apollo-session-'), 'Disposable session runner required');
check(DB::getDriverName() === 'pgsql' && DB::getDatabaseName() === 'apollo_session_test', 'Disposable database required');
$action = $argv[1] ?? '';
if ($action === 'seed') {
    $data = [];
    foreach (['reservations', 'operations', 'sales', 'administrator', 'finance', 'unenrolled', 'disabled', 'unassigned'] as $profile) {
        $mfa = AppAuthentication::make()->recoverable();
        $user = User::withoutEvents(fn (): User => User::query()->forceCreate([
            'name'                      => 'Synthetic session user', 'email' => Str::uuid().'@example.invalid',
            'password'                  => Hash::make((string) getenv('APOLLO_AUTH_TEST_PASSWORD')), 'is_active' => $profile !== 'disabled',
            'app_authentication_secret' => in_array($profile, ['administrator', 'finance'], true) ? $mfa->generateSecret() : null,
        ]));
        $membershipId = (string) Str::uuid();
        if ($profile !== 'unassigned') {
            DB::table('apollo_identity_memberships')->insert([
                'id'              => $membershipId, 'user_id' => $user->getKey(), 'operator_id' => 'operator-a',
                'profile'         => $profile === 'unenrolled' ? 'finance' : ($profile === 'disabled' ? 'sales' : $profile),
                'package_version' => 1, 'active' => true, 'starts_at' => gmdate('Y-m-d H:i:s', time() - 60),
            ]);
        }
        $recovery = $mfa->generateRecoveryCodes()[0];
        User::withoutEvents(fn () => $mfa->saveRecoveryCodes($user, [$recovery]));
        $data[$profile] = ['id' => $user->getKey(), 'email' => $user->email, 'membership' => $membershipId, 'recovery' => $recovery];
    }
    echo json_encode($data, JSON_THROW_ON_ERROR);
    exit;
}
$user = User::query()->whereKey($argv[2] ?? null)->where('name', 'Synthetic session user')->firstOrFail();
if ($action === 'code') {
    echo AppAuthentication::make()->getCurrentCode($user);
} elseif ($action === 'disable') {
    DB::table('users')->where('id', $user->getKey())->update(['is_active' => false]);
} elseif ($action === 'password') {
    DB::table('users')->where('id', $user->getKey())->update(['password' => Hash::make(Str::random(48))]);
} elseif ($action === 'membership') {
    DB::table('apollo_identity_memberships')->where('user_id', $user->getKey())->update(['active' => false]);
} elseif ($action === 'mfa') {
    User::withoutEvents(fn () => $user->saveAppAuthenticationSecret(AppAuthentication::make()->generateSecret()));
} elseif ($action === 'expire') {
    foreach (DB::table('sessions')->where('user_id', $user->getKey())->get() as $session) {
        $payload = unserialize(base64_decode($session->payload), ['allowed_classes' => false]);
        $payload['apollo.authentication']['issued_at'] = time() - 9 * 3600;
        DB::table('sessions')->where('id', $session->id)->update(['payload' => base64_encode(serialize($payload))]);
    }
} else {
    throw new RuntimeException('Unknown fixture action');
}
