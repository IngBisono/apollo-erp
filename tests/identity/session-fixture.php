<?php

declare(strict_types=1);

use Apollo\Identity\Application\MfaRecoveryStore;
use Apollo\Identity\Infrastructure\PasswordRecovery;
use Filament\Auth\MultiFactor\App\AppAuthentication;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;
use Symfony\Component\Mailer\Transport\Smtp\EsmtpTransport;
use Webkul\Security\Models\User;

require __DIR__.'/support.php';
$app = require $root.'/apps/apollo/bootstrap.php';
$app->make(Kernel::class)->bootstrap();
set_exception_handler(function (Throwable $error): void {
    fwrite(STDERR, 'Fixture failed: '.$error::class.' at '.basename($error->getFile()).':'.$error->getLine().PHP_EOL);
    exit(1);
});
check(str_starts_with((string) getenv('APOLLO_TEST_CONTAINER'), 'apollo-session-'), 'Disposable session runner required');
check(DB::getDriverName() === 'pgsql' && DB::getDatabaseName() === 'apollo_session_test', 'Disposable database required');
$action = $argv[1] ?? '';
if (in_array($action, ['catalog-fixtures', 'catalog-verify-move', 'catalog-limit'], true)) {
    require dirname(__DIR__).'/catalog/fixture.php';
}
if (in_array($action, ['parties-seed', 'parties-archive', 'parties-check-privacy'], true)) {
    require dirname(__DIR__).'/parties/fixture.php';
}
if ($action === 'finance-seed') {
    require dirname(__DIR__).'/finance/fixture.php';
}
if ($action === 'rates-legacy-history') {
    require dirname(__DIR__).'/rates/fixture.php';
}
if ($action === 'seed') {
    $data = [];
    $catalogProfiles = ['reservations', 'operations', 'operations-view-only', 'sales', 'administrator', 'finance', 'support-enrolled', 'mfa-admin-branch'];
    foreach (['reservations', 'operations', 'operations-view-only', 'sales', 'administrator', 'finance', 'unenrolled', 'disabled', 'unassigned',
        'enroll-expire', 'enroll-password', 'enroll-membership', 'enroll-disabled', 'enroll-rate', 'enroll-rollback',
        'enroll-other-operator', 'enroll-cancel', 'enroll-locked-expire', 'switch-target',
        'reset-success', 'reset-finance', 'reset-literal', 'reset-expire', 'reset-disable', 'reset-member', 'reset-audit', 'reset-queued',
        'reset-notice-disabled', 'reset-notice-member', 'manage-admin', 'manage-reservations', 'manage-sales', 'manage-foreign', 'manage-mfa',
        'fence-session', 'fence-factors', 'fence-enroll', 'fence-reset',
        'mfa-admin-approver', 'mfa-admin-branch', 'mfa-admin-target', 'mfa-admin-rollback', 'mfa-admin-shared',
        'mfa-admin-hide',
        'mfa-admin-enrollment-approver', 'mfa-admin-enrollment-target',
        'mfa-admin-enrollment-expire', 'mfa-admin-enrollment-rate', 'mfa-admin-enrollment-shared',
        'mfa-admin-enrollment-cancel', 'mfa-admin-enrollment-rollback', 'mfa-admin-enrollment-password',
        'mfa-admin-enrollment-disabled', 'mfa-admin-enrollment-renew',
        'mfa-admin-enrollment-token-other',
        'mfa-negative-reservations', 'mfa-negative-operations', 'mfa-negative-sales', 'mfa-negative-finance',
        'mfa-negative-technical-support', 'mfa-admin-matrix-target',
        'support-enrolled', 'support-unenrolled', 'support-foreign', 'support-hybrid', 'support-admin'] as $profile) {
        if (($argv[2] ?? null) === 'catalog' && ! in_array($profile, $catalogProfiles, true)) {
            continue;
        }
        $mfa = AppAuthentication::make()->recoverable();
        $user = User::withoutEvents(fn (): User => User::query()->forceCreate([
            'name'                      => 'Synthetic session user', 'email' => Str::uuid().'@example.invalid',
            'password'                  => Hash::make((string) getenv('APOLLO_AUTH_TEST_PASSWORD')), 'is_active' => $profile !== 'disabled',
            'app_authentication_secret' => in_array($profile, ['administrator', 'finance', 'reset-finance', 'manage-admin', 'manage-mfa', 'fence-factors', 'support-enrolled', 'support-foreign', 'support-admin'], true)
                || str_starts_with($profile, 'mfa-admin-') || str_starts_with($profile, 'mfa-negative-') ? $mfa->generateSecret() : null,
        ]));
        $membershipId = $profile === 'operations-view-only'
            ? substr_replace((string) Str::uuid(), '00000000', 0, 8)
            : (string) Str::uuid();
        if ($profile !== 'unassigned') {
            DB::table('apollo_identity_memberships')->insert([
                'id'      => $membershipId, 'user_id' => $user->getKey(), 'operator_id' => in_array($profile, ['enroll-other-operator', 'manage-foreign', 'support-foreign'], true) ? 'operator-b' : 'operator-a',
                'profile' => match ($profile) {
                    'operations-view-only'                                                              => 'operations',
                    'support-enrolled', 'support-unenrolled', 'support-foreign'                         => 'technical-support',
                    'support-hybrid'                                                                    => 'reservations', 'support-admin' => 'administrator',
                    'mfa-admin-approver', 'mfa-admin-branch', 'mfa-admin-enrollment-approver'           => 'administrator',
                    'mfa-admin-enrollment-target'                                                       => 'reservations',
                    'mfa-admin-target', 'mfa-admin-shared', 'mfa-admin-hide', 'mfa-admin-matrix-target' => 'reservations', 'mfa-admin-rollback' => 'sales',
                    'fence-session', 'fence-reset'                                                      => 'reservations', 'fence-factors', 'fence-enroll' => 'finance',
                    'manage-admin'                                                                      => 'administrator', 'manage-reservations', 'manage-mfa' => 'reservations', 'manage-sales', 'manage-foreign' => 'sales',
                    default                                                                             => str_starts_with($profile, 'mfa-admin-enrollment-') ? 'reservations' : (str_starts_with($profile, 'mfa-negative-') ? substr($profile, strlen('mfa-negative-')) : ($profile === 'unenrolled' || str_starts_with($profile, 'enroll-') || $profile === 'reset-finance' ? 'finance' : (in_array($profile, ['disabled', 'switch-target'], true) || str_starts_with($profile, 'reset-') ? 'sales' : $profile))),
                },
                'package_version' => 1, 'active' => true, 'starts_at' => gmdate('c', time() - 60),
                'branch_id'       => $profile === 'mfa-admin-branch' ? 'branch-a' : null,
                'ends_at'         => in_array($profile, ['support-enrolled', 'support-unenrolled', 'support-foreign', 'mfa-negative-technical-support'], true) ? gmdate('c', time() + 3600) : null,
                'support_ticket'  => in_array($profile, ['support-enrolled', 'support-unenrolled', 'support-foreign', 'mfa-negative-technical-support'], true) ? 'SYNTHETIC-42' : null,
            ]);
        }
        $recovery = $mfa->generateRecoveryCodes()[0];
        User::withoutEvents(fn () => $mfa->saveRecoveryCodes($user, [$recovery]));
        $data[$profile] = ['id' => $user->getKey(), 'email' => $user->email, 'membership' => $membershipId, 'recovery' => $recovery];
    }
    echo json_encode($data, JSON_THROW_ON_ERROR);
    exit;
}
if ($action === 'authorization-state' && isset($argv[2])) {
    $operator = $argv[2];
    check(in_array($operator, ['operator-a', 'operator-b'], true), 'Synthetic operator required');
    $memberships = DB::table('apollo_identity_memberships')->where('operator_id', $operator)->orderBy('id')->get();
    check($memberships->isNotEmpty(), 'Synthetic operator must have persisted memberships');
    $changes = DB::table('apollo_identity_membership_changes')->where('operator_id', $operator)->orderBy('operation_id')->get();
    $events = DB::table('apollo_identity_security_events')->where('operator_id', $operator)->orderBy('id')->get();
    $grants = DB::table('apollo_identity_mfa_recovery_grants')->where('operator_id', $operator)->orderBy('operation_id')->get();
    echo hash('sha256', json_encode([$memberships, $changes, $events, $grants], JSON_THROW_ON_ERROR));
    exit;
}
if ($action === 'authorization-grant-operator') {
    $operationId = $argv[2] ?? '';
    check(Str::isUuid($operationId), 'Synthetic operation ID required');
    $operator = DB::table('apollo_identity_mfa_recovery_grants')->where('operation_id', $operationId)->value('operator_id');
    check($operator === 'operator-a', 'The recovery grant must be persisted in the configured operator');
    echo 'Fixture action verified';
    exit;
}
if (in_array($action, ['authorization-state', 'authorization-state-control'], true)) {
    require __DIR__.'/authorization-state.php';
    exit;
}
if ($action === 'clear-limits') {
    Cache::flush();
    echo 'Fixture action verified';
    exit;
}
if ($action === 'oracle-fail') {
    check(false, 'Synthetic fixture assertion failure');
}
if ($action === 'database-timezone') {
    // Only this disposable database; new PHP connections must exercise a non-UTC zone.
    DB::statement("ALTER DATABASE apollo_session_test SET timezone TO 'America/Santo_Domingo'");
    echo 'Fixture action verified';
    exit;
}
if ($action === 'password-transport') {
    $recovery = $app->make(PasswordRecovery::class);
    $original = config('mail.mailers.smtp');
    $origin = config('apollo.frontend_origin');
    $environment = $app->environment();
    $recovery->configuration(); // Local sink is a positive control, not a bypass in production.
    foreach ([
        [[], 'testing', true],
        [['host' => 'smtp.example.invalid', 'port' => 2525], 'testing', false],
        [['host' => 'smtp.example.invalid', 'port' => 2525, 'require_tls' => true], 'testing', true],
        [['host' => 'smtp.example.invalid', 'port' => 465], 'testing', true],
        [['host' => 'smtp.example.invalid', 'scheme' => 'smtps'], 'testing', true],
        [['host' => 'smtp.example.invalid', 'port' => 465, 'verify_peer' => false], 'testing', false],
        [['host' => 'smtp.example.invalid', 'require_tls' => true, 'verify_peer' => 'false'], 'testing', false],
        [[], 'production', false],
        [['port' => 465], 'production', true],
    ] as [$overrides, $testEnvironment, $accepted]) {
        config(['mail.mailers.smtp' => array_replace($original, $overrides), 'apollo.frontend_origin' => 'https://apollo.example.invalid']);
        $app->instance('env', $testEnvironment);
        $allowed = true;
        try {
            $recovery->configuration();
        } catch (RuntimeException) {
            $allowed = false;
        }
        check($allowed === $accepted, 'SMTP policy must reject plaintext/invalid certificates outside the local fixture');
        if ($accepted) {
            // Build the actual installed transport without connecting, resolving
            // DNS or sending mail. Prove policy and transport agree on TLS.
            Mail::purge('smtp');
            $transport = Mail::mailer('smtp')->getSymfonyTransport();
            check($transport instanceof EsmtpTransport, 'Canonical SMTP transport');
            if (($overrides['host'] ?? '127.0.0.1') !== '127.0.0.1' || $testEnvironment === 'production') {
                check($transport->isTlsRequired() || $transport->getStream()->isTLS(), 'Accepted remote transport must enforce TLS');
            }
        }
    }
    config(['mail.mailers.smtp' => $original, 'apollo.frontend_origin' => $origin]);
    $app->instance('env', $environment);
    Mail::purge('smtp');
    $recovery->configuration();

    $applicationUrl = config('app.url');
    $localDelivery = config('apollo.local_delivery');
    $localOrigin = 'http://127.0.0.1:49999';
    $localSmtp = array_replace($original, ['host' => '127.0.0.1', 'port' => (int) $original['port']]);
    $capability = ['origin' => $localOrigin, 'smtp_host' => '127.0.0.1', 'smtp_port' => $localSmtp['port']];
    // The deployment publishes an exact capability; a preview environment alone
    // is not permission for plaintext mail or a non-HTTPS recovery link.
    foreach ([
        [[], 'preview', true], [[], 'staging', true],
        [['apollo.local_delivery' => null], 'preview', false],
        [['apollo.local_delivery' => $capability + ['extra' => true]], 'preview', false],
        [['apollo.local_delivery' => array_replace($capability, ['smtp_port' => 0])], 'preview', false],
        [['apollo.local_delivery' => array_replace($capability, ['smtp_port' => (string) $localSmtp['port']])], 'preview', false],
        [['app.url' => 'http://127.0.0.1:49998'], 'preview', false],
        [['mail.mailers.smtp.host' => 'smtp.example.invalid'], 'preview', false],
        [['mail.mailers.smtp.port' => $localSmtp['port'] + 1], 'preview', false],
        [['apollo.frontend_origin' => $localOrigin.'/unsafe'], 'preview', false],
        [['apollo.frontend_origin'  => 'http://127.0.0.1:0', 'app.url' => 'http://127.0.0.1:0',
            'apollo.local_delivery' => array_replace($capability, ['origin' => 'http://127.0.0.1:0'])], 'preview', false],
        [['apollo.frontend_origin'  => 'http://127.0.0.1:65536', 'app.url' => 'http://127.0.0.1:65536',
            'apollo.local_delivery' => array_replace($capability, ['origin' => 'http://127.0.0.1:65536'])], 'preview', false],
        [[], 'production', false],
    ] as [$overrides, $testEnvironment, $accepted]) {
        config(['mail.mailers.smtp' => $localSmtp, 'apollo.frontend_origin' => $localOrigin,
            'app.url'               => $localOrigin, 'apollo.local_delivery' => $capability]);
        config($overrides);
        $app->instance('env', $testEnvironment);
        $allowed = true;
        try {
            $recovery->configuration();
        } catch (RuntimeException) {
            $allowed = false;
        }
        check($allowed === $accepted, 'Dedicated local delivery must match its exact origin and SMTP capability');
    }
    config(['mail.mailers.smtp' => $original, 'apollo.frontend_origin' => $origin,
        'app.url'               => $applicationUrl, 'apollo.local_delivery' => $localDelivery]);
    $app->instance('env', $environment);
    Mail::purge('smtp');
    $recovery->configuration();
    echo 'Fixture action verified';
    exit;
}
$user = User::query()->whereKey($argv[2] ?? null)->where('name', 'Synthetic session user')->firstOrFail();
if (in_array($action, ['support-expire', 'support-restore'], true)) {
    $query = DB::table('apollo_identity_memberships')->where('user_id', $user->getKey())
        ->where('operator_id', 'operator-a')->where('profile', 'technical-support')->where('active', true);
    check($query->count() === 1, 'Exactly one owned support grant required');
    $query->update(['ends_at' => gmdate('c', time() + ($action === 'support-expire' ? -1 : 3600))]);
    echo 'Fixture action verified';
    exit;
}
if (str_starts_with($action, 'mfa-recovery-')) {
    require __DIR__.'/mfa-recovery-enrollment-fixture.php';
    exit;
}
if (str_starts_with($action, 'mfa-admin-')) {
    require __DIR__.'/mfa-administration-fixture.php';
    exit;
}
if (in_array($action, ['recovery-begin', 'recovery-finish', 'recovery-pending'], true)) {
    check(DB::table('apollo_identity_memberships')->where('user_id', $user->getKey())->where('operator_id', 'operator-a')->exists(), 'Synthetic own account required');
    $store = $app->make(MfaRecoveryStore::class);
    if ($action === 'recovery-pending') {
        check($store->state((int) $user->getKey())->pending, 'Password reset must not release pending MFA recovery');
    } else {
        // State simulation only: no authorization API or production recovery is invoked.
        $store->atomic('operator-a', [(int) $user->getKey()], function () use ($store, $user, $action): array {
            $old = $store->state((int) $user->getKey());
            $store->saveState($action === 'recovery-begin' ? $old->begin() : $old->finish(), $old->revision);

            return [];
        });
    }
} elseif ($action === 'password-literal') {
    // A public synthetic phrase's hash is the literal new password, not a stored user hash.
    echo Hash::make('Synthetic public phrase');
    exit;
} elseif ($action === 'password-state') {
    echo json_encode([
        'password'        => hash('sha256', $user->getAuthPassword()),
        'mfa'             => hash('sha256', (string) $user->getAppAuthenticationSecret()),
        'memberships'     => hash('sha256', json_encode(DB::table('apollo_identity_memberships')->where('user_id', $user->getKey())->orderBy('id')->get(), JSON_THROW_ON_ERROR)),
        'token'           => DB::table('password_reset_tokens')->where('email', $user->email)->exists(),
        'events'          => DB::table('apollo_identity_security_events')->where('user_id', $user->getKey())->where('event', 'password_reset')->count(),
        'jobs'            => DB::table('jobs')->count(), 'failed_jobs' => DB::table('failed_jobs')->count(),
        'failure_classes' => DB::table('failed_jobs')->pluck('exception')->map(function (string $error): string {
            $kind = preg_match('/^([A-Za-z0-9_\\\\]+):/', $error, $match) ? $match[1] : 'Unknown queue failure';
            $firstLine = strtok($error, "\n");
            if (is_string($firstLine) && preg_match('/ in (.+):([0-9]+)\r?$/', $firstLine, $location)) {
                $kind .= ' at '.basename($location[1]).':'.$location[2];
            }

            return $kind;
        })->all(),
    ], JSON_THROW_ON_ERROR);
    exit;
} elseif ($action === 'password-storage') {
    $stored = DB::table('password_reset_tokens')->where('email', $user->email)->value('token');
    check(is_string($stored) && Hash::isHashed($stored), 'Canonical token is hashed');
    $jobs = DB::table('jobs')->get();
    check($jobs->isNotEmpty(), 'Queued delivery positive control');
    $found = false;
    foreach ($jobs as $job) {
        $payload = json_decode($job->payload, true, flags: JSON_THROW_ON_ERROR);
        $decoded = Crypt::decryptString($payload['data']['command']);
        if (preg_match('/s:64:"([a-f0-9]{64})";/', $decoded, $matches) && Hash::check($matches[1], $stored)) {
            check(! str_contains($job->payload, $matches[1]), 'No plaintext token in jobs');
            $found = true;
        }
    }
    check($found, 'Actual encrypted job must contain the matching token');
} elseif ($action === 'password-token-expire') {
    check(DB::table('password_reset_tokens')->where('email', $user->email)->exists(), 'Expiry positive control');
    DB::table('password_reset_tokens')->where('email', $user->email)->update(['created_at' => gmdate('Y-m-d H:i:s', time() - 61 * 60)]);
} elseif ($action === 'code') {
    echo AppAuthentication::make()->getCurrentCode($user);
} elseif ($action === 'disable') {
    DB::table('users')->where('id', $user->getKey())->update(['is_active' => false]);
} elseif ($action === 'password') {
    DB::table('users')->where('id', $user->getKey())->update(['password' => Hash::make(Str::random(48))]);
} elseif ($action === 'membership') {
    DB::table('apollo_identity_memberships')->where('user_id', $user->getKey())->update(['active' => false]);
} elseif ($action === 'context-add-operations') {
    check(DB::table('apollo_identity_memberships')->where('user_id', $user->getKey())->where('profile', 'sales')->exists(), 'Synthetic sales positive control required');
    DB::table('apollo_identity_memberships')->insert([
        'id'      => (string) Str::uuid(), 'user_id' => $user->getKey(), 'operator_id' => 'operator-a',
        'profile' => 'operations', 'branch_id' => 'branch-a', 'package_version' => 1,
        'active'  => true, 'starts_at' => gmdate('c', time() - 60),
    ]);
    check(DB::table('apollo_identity_memberships')->where('user_id', $user->getKey())->count() === 2, 'Two distinct synthetic contexts');
} elseif ($action === 'context-move-operations') {
    $changed = DB::table('apollo_identity_memberships')->where('user_id', $user->getKey())
        ->where('operator_id', 'operator-a')->where('profile', 'operations')->where('active', true)
        ->update(['branch_id' => 'branch-b', 'revision' => 2]);
    check($changed === 1, 'Must move exactly the synthetic operations context');
} elseif ($action === 'context-revoke-operations') {
    $changed = DB::table('apollo_identity_memberships')->where('user_id', $user->getKey())
        ->where('operator_id', 'operator-a')->where('profile', 'operations')->where('active', true)->update(['active' => false]);
    check($changed === 1, 'Must revoke exactly the positive operations context');
    check(DB::table('apollo_identity_memberships')->where('user_id', $user->getKey())->where('profile', 'sales')->where('active', true)->exists(), 'Other synthetic context remains valid');
} elseif ($action === 'security-events') {
    for ($index = 0; $index < 32; $index++) {
        DB::table('apollo_identity_security_events')->insert(['id' => (string) Str::uuid(), 'user_id' => $user->getKey(),
            'operator_id'                                          => 'operator-a', 'event' => 'mfa_enrolled', 'occurred_at' => gmdate('c')]);
    }
    DB::table('apollo_identity_security_events')->insert(['id' => (string) Str::uuid(), 'user_id' => $user->getKey(),
        'operator_id'                                          => 'operator-b', 'event' => 'foreign-control', 'occurred_at' => gmdate('c')]);
} elseif (in_array($action, ['audit-branch', 'audit-full'], true)) {
    DB::table('apollo_identity_memberships')->where('user_id', $user->getKey())
        ->update(['branch_id' => $action === 'audit-branch' ? 'branch-a' : null]);
} elseif ($action === 'mfa') {
    User::withoutEvents(fn () => $user->saveAppAuthenticationSecret(AppAuthentication::make()->generateSecret()));
} elseif ($action === 'expire') {
    foreach (DB::table('sessions')->where('user_id', $user->getKey())->get() as $session) {
        $payload = unserialize(base64_decode($session->payload), ['allowed_classes' => false]);
        check(isset($payload['apollo']['authentication']['fingerprint']), 'Existing session proof required for expiry check');
        $payload['apollo']['authentication']['issued_at'] = time() - 9 * 3600;
        DB::table('sessions')->where('id', $session->id)->update(['payload' => base64_encode(serialize($payload))]);
    }
} elseif (in_array($action, ['enrollment-code', 'expire-enrollment', 'wait-enrollment-expiry'], true)) {
    $input = json_decode(stream_get_contents(STDIN), true, flags: JSON_THROW_ON_ERROR);
    foreach (DB::table('sessions')->get() as $session) {
        $payload = unserialize(base64_decode($session->payload), ['allowed_classes' => false]);
        $encrypted = $payload['apollo']['enrollment'] ?? null;
        if (! is_string($encrypted)) {
            continue;
        }
        $challenge = json_decode(Crypt::decryptString($encrypted), true, flags: JSON_THROW_ON_ERROR);
        if ($challenge['user_id'] !== (int) $user->getKey() || (isset($input['secret']) && $challenge['secret'] !== $input['secret'])) {
            continue;
        }
        check(! str_contains($session->payload, $challenge['secret']), 'Pending secret must be encrypted');
        check(! str_contains(base64_decode($session->payload), $challenge['secret']), 'Pending secret not encoded plaintext');
        if ($action === 'enrollment-code') {
            echo AppAuthentication::make()->getCurrentCode($user, $challenge['secret']);
        } else {
            $challenge['issued_at'] = time() - ($action === 'wait-enrollment-expiry' ? 295 : 301);
            $payload['apollo']['enrollment'] = Crypt::encryptString(json_encode($challenge, JSON_THROW_ON_ERROR));
            DB::table('sessions')->where('id', $session->id)->update(['payload' => base64_encode(serialize($payload))]);
            if ($action === 'wait-enrollment-expiry') {
                $key = 'apollo.enrollment.'.hash_hmac('sha256', (string) $user->getKey(), (string) config('app.key')).'.lock';
                check(Cache::lock($key, 8)->get(), 'Expiry control must hold the shared lock');
                check(DB::table('cache_locks')->where('key', (string) config('cache.prefix').$key)->exists(), 'Lock oracle must find its positive control');
            }
            echo 'Fixture action verified';
        }
        exit;
    }
    throw new RuntimeException('Missing pending enrollment fixture');
} elseif ($action === 'enrollment-storage') {
    $secret = $user->getAppAuthenticationSecret();
    check(filled($secret) && $user->getRawOriginal('app_authentication_secret') !== $secret, 'Canonical MFA is encrypted');
    $codes = $user->getAppAuthenticationRecoveryCodes();
    check(count($codes ?? []) === 8, 'Eight hashed recovery codes');
    foreach ($codes as $code) {
        check(Hash::isHashed($code), 'Recovery code must be hashed');
    }
    $events = DB::table('apollo_identity_security_events')->where('user_id', $user->getKey())->get();
    check($events->count() === 1 && $events[0]->event === 'mfa_enrolled' && $events[0]->operator_id === 'operator-a', 'Single scoped audit');
    check(DB::selectOne('SHOW timezone')->TimeZone === 'America/Santo_Domingo', 'Non-UTC audit regression precondition');
    $age = DB::table('apollo_identity_security_events')->where('user_id', $user->getKey())
        ->selectRaw('EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - occurred_at)) AS seconds')->value('seconds');
    check((float) $age >= 0 && (float) $age < 120, 'Audit instant must not shift with the connection timezone');
    check(! str_contains(json_encode($events, JSON_THROW_ON_ERROR), $secret), 'No secret in audit');
    echo 'Enrollment storage verified';
} elseif ($action === 'enrollment-empty') {
    check(blank($user->getAppAuthenticationSecret()), 'Rejected attempt cannot activate MFA');
    check(! DB::table('apollo_identity_security_events')->where('user_id', $user->getKey())->exists(), 'Rejected attempt cannot append successful audit');
} elseif ($action === 'enrollment-waited') {
    $key = 'apollo.enrollment.'.hash_hmac('sha256', (string) $user->getKey(), (string) config('app.key')).'.lock';
    // A pre-lock rejection leaves our row behind; only the callback releases it.
    $storedKey = (string) config('cache.prefix').$key;
    check(! DB::table('cache_locks')->where('key', $storedKey)->exists(), 'Confirm must acquire and release the expired lock');
} elseif ($action === 'audit-fail') {
    DB::statement("CREATE FUNCTION apollo_test_reject_audit() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''synthetic audit failure''; END;'");
    DB::statement('CREATE TRIGGER apollo_test_reject_audit BEFORE INSERT ON apollo_identity_security_events FOR EACH ROW EXECUTE FUNCTION apollo_test_reject_audit()');
} elseif ($action === 'audit-restore') {
    DB::statement('DROP TRIGGER apollo_test_reject_audit ON apollo_identity_security_events');
    DB::statement('DROP FUNCTION apollo_test_reject_audit()');
} else {
    throw new RuntimeException('Unknown fixture action');
}
if (! in_array($action, ['code'], true)) {
    echo 'Fixture action verified';
}
