<?php

declare(strict_types=1);

use Apollo\Identity\Application\MfaRecoveryChallengeConfirm;
use Apollo\Identity\Application\MfaRecoveryChallengeStart;
use Apollo\Identity\Application\MfaRecoveryStore;
use Apollo\Identity\Domain\EnrollmentRejected;
use Apollo\Identity\Infrastructure\MfaRecoveryEnrollment;
use Apollo\Identity\Infrastructure\SessionAuthentication;
use Filament\Auth\MultiFactor\App\AppAuthentication;
use Illuminate\Http\Request;
use Illuminate\Session\ArraySessionHandler;
use Illuminate\Session\Store;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Timebox;

// Parent has already required disposable database, account and container guards.
$input = json_decode(stream_get_contents(STDIN), true, flags: JSON_THROW_ON_ERROR);
$table = DB::table('apollo_identity_mfa_recovery_challenges')->where('user_id', $user->getKey());
if ($action === 'mfa-recovery-timebox') {
    check(blank($user->getAppAuthenticationSecret()) && app(MfaRecoveryStore::class)->state((int) $user->getKey())->pending, 'Known pending account must reach password validation');
    check(! $user->newQuery()->where('email', 'unknown@example.invalid')->exists(), 'Unknown identity positive control');
    $timebox = new class extends Timebox
    {
        public array $durations = [];

        public function call(callable $callback, int $microseconds)
        {
            $this->durations[] = $microseconds;

            return parent::call($callback, $microseconds);
        }

        protected function usleep(int $microseconds)
        {
            check($microseconds > 0, 'Only a positive remainder may sleep');
        }
    };
    $adapter = new MfaRecoveryEnrollment(app(MfaRecoveryChallengeStart::class), app(MfaRecoveryChallengeConfirm::class),
        app(SessionAuthentication::class), $timebox);
    foreach ([$user->email, 'unknown@example.invalid'] as $email) {
        $request = Request::create('/api/apollo/v1/session/mfa/recovery/start', 'POST');
        $session = new Store('synthetic_recovery_timebox', new ArraySessionHandler(120));
        $session->start();
        $request->setLaravelSession($session);
        $timebox->returnEarly(); // A prior success must never exempt the next denial.
        fails(fn () => $adapter->start($request, $email, 'Synthetic incorrect password', str_repeat('a', 64)), EnrollmentRejected::class);
        check(! $timebox->earlyReturn, 'Every denial resets the canonical timebox');
    }
    check($timebox->durations === [200000, 200000], 'Known and unknown denial must traverse the same canonical timebox');
} elseif ($action === 'mfa-recovery-code') {
    $row = $table->whereNull('completed_at')->whereNotNull('encrypted_secret')->sole();
    $secret = Crypt::decryptString($row->encrypted_secret);
    check($secret === $input['secret'], 'Known synthetic challenge');
    echo AppAuthentication::make()->getCurrentCode($user, $secret);
    exit;
} elseif ($action === 'mfa-recovery-attempts') {
    check($table->sole()->attempts === $input['attempts'], 'Persistent attempt budget');
} elseif ($action === 'mfa-recovery-expire-grant') {
    $grant = DB::table('apollo_identity_mfa_recovery_grants')->where('user_id', $user->getKey());
    check($grant->count() === 1, 'Grant expiry positive control');
    $checkpoint = time();
    $grant->update(['issued_at' => gmdate('c', $checkpoint - 601), 'expires_at' => gmdate('c', $checkpoint - 1)]);
} elseif ($action === 'mfa-recovery-expire-challenge') {
    check($table->count() === 1, 'Challenge expiry positive control');
    $checkpoint = time();
    $issued = gmdate('c', $checkpoint - 301);
    $table->update(['issued_at' => $issued, 'expires_at' => gmdate('c', $checkpoint - 1)]);
    // Keep the grant valid and internally consistent: this negative control
    // must fail because the challenge expired, not a malformed grant timestamp.
    DB::table('apollo_identity_mfa_recovery_grants')->where('user_id', $user->getKey())->update([
        'issued_at' => gmdate('c', $checkpoint - 310), 'expires_at' => gmdate('c', $checkpoint + 290), 'consumed_at' => $issued,
    ]);
} elseif ($action === 'mfa-recovery-storage') {
    check($user->getAppAuthenticationSecret() === $input['secret'], 'Only the new canonical MFA secret');
    check($user->getRawOriginal('app_authentication_secret') !== $input['secret'], 'Canonical factor encrypted');
    $codes = $user->getAppAuthenticationRecoveryCodes();
    check(count($codes ?? []) === 8 && count($input['codes']) === 8, 'Eight new codes');
    foreach ($codes as $index => $hash) {
        check(Hash::isHashed($hash) && Hash::check($input['codes'][$index], $hash), 'Canonical recovery codes hashed');
    }
    $row = $table->sole();
    check($row->completed_at !== null && $row->encrypted_secret === null, 'Spent challenge secret retired');
    $events = DB::table('apollo_identity_security_events')->where('user_id', $user->getKey())->get();
    check($events->count() === 1 && $events[0]->event === 'mfa_recovered', 'Exactly one canonical recovery audit');
    check(! str_contains(json_encode($events, JSON_THROW_ON_ERROR), $input['secret']), 'Audit excludes secret');
    foreach (DB::table('sessions')->get() as $session) {
        $payload = base64_decode($session->payload);
        check(! str_contains($payload, $input['secret']), 'Session excludes secret');
        foreach ($input['codes'] as $code) {
            check(! str_contains($payload, $code), 'Session excludes recovery codes');
        }
    }
} elseif ($action === 'mfa-recovery-pending') {
    check(app(MfaRecoveryStore::class)->state((int) $user->getKey())->pending, 'Pending fence remains');
    check(blank($user->getAppAuthenticationSecret()), 'Rejected challenge cannot activate MFA');
    check(! DB::table('apollo_identity_security_events')->where('user_id', $user->getKey())->where('event', 'mfa_recovered')->exists(), 'No false successful audit');
} else {
    throw new RuntimeException('Unknown MFA recovery fixture action');
}
echo 'Fixture action verified';
