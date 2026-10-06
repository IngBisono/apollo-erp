<?php

declare(strict_types=1);

use Filament\Auth\MultiFactor\App\AppAuthentication;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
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
if ($action === 'seed') {
    $data = [];
    foreach (['reservations', 'operations', 'sales', 'administrator', 'finance', 'unenrolled', 'disabled', 'unassigned',
        'enroll-expire', 'enroll-password', 'enroll-membership', 'enroll-disabled', 'enroll-rate', 'enroll-rollback',
        'enroll-other-operator', 'enroll-cancel', 'enroll-locked-expire', 'switch-target'] as $profile) {
        $mfa = AppAuthentication::make()->recoverable();
        $user = User::withoutEvents(fn (): User => User::query()->forceCreate([
            'name'                      => 'Synthetic session user', 'email' => Str::uuid().'@example.invalid',
            'password'                  => Hash::make((string) getenv('APOLLO_AUTH_TEST_PASSWORD')), 'is_active' => $profile !== 'disabled',
            'app_authentication_secret' => in_array($profile, ['administrator', 'finance'], true) ? $mfa->generateSecret() : null,
        ]));
        $membershipId = (string) Str::uuid();
        if ($profile !== 'unassigned') {
            DB::table('apollo_identity_memberships')->insert([
                'id'              => $membershipId, 'user_id' => $user->getKey(), 'operator_id' => $profile === 'enroll-other-operator' ? 'operator-b' : 'operator-a',
                'profile'         => $profile === 'unenrolled' || str_starts_with($profile, 'enroll-') ? 'finance' : (in_array($profile, ['disabled', 'switch-target'], true) ? 'sales' : $profile),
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
