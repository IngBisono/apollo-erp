<?php

declare(strict_types=1);

use Apollo\Identity\Application\MfaRecoveryChallengeConfirm;
use Apollo\Identity\Application\MfaRecoveryChallengeStart;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\EnrollmentRejected;
use Apollo\Identity\Infrastructure\SessionAuthentication;
use Filament\Auth\MultiFactor\App\AppAuthentication;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Webkul\Security\Models\User;

function confirmationTarget(): array
{
    [$target, $password, $token] = challengeTarget();
    $sessionHash = hash('sha256', Str::random(40));
    $challenge = app(MfaRecoveryChallengeStart::class)->start($target->id, 'operator-a', $password, $token, $sessionHash);

    return [$target, $challenge, $sessionHash];
}
function confirmationSnapshot(User $target): array
{
    return [...personalSnapshot($target),
        'challenges' => DB::table('apollo_identity_mfa_recovery_challenges')->where('user_id', $target->id)->orderBy('id')->get()->toArray(),
        'events'     => DB::table('apollo_identity_security_events')->where('user_id', $target->id)->orderBy('id')->get()->toArray()];
}

$recoveryStage = 'confirmation positive control';
$confirmRecovery = app(MfaRecoveryChallengeConfirm::class);
[$confirmedUser, $confirmedChallenge, $confirmedSession] = confirmationTarget();
$confirmedBefore = confirmationSnapshot($confirmedUser);
$confirmedSecret = Crypt::decryptString($confirmedChallenge->encryptedSecret);
$confirmedCode = AppAuthentication::make()->getCurrentCode($confirmedUser, $confirmedSecret);
$confirmedResult = $confirmRecovery->confirm($confirmedUser->id, 'operator-a', $confirmedChallenge->id, $confirmedSession, $confirmedCode);
$confirmedAfter = confirmationSnapshot($confirmedUser);
check(count($confirmedResult['recovery_codes']) === 8 && count(array_unique($confirmedResult['recovery_codes'])) === 8, 'Successful confirmation discloses eight distinct new codes once');
check($confirmedResult['user_id'] === $confirmedUser->id && $confirmedResult['revision'] === 2, 'Confirmation reports the committed canonical identity and final epoch');
check($confirmedUser->fresh()->getAppAuthenticationSecret() === $confirmedSecret &&
    $confirmedAfter['user']['app_authentication_secret'] !== $confirmedSecret, 'New MFA is activated using canonical encrypted casts');
check($confirmedAfter['state'][0]->pending === false && $confirmedAfter['state'][0]->revision === 2, 'Successful MFA advances epoch and removes pending fence');
check($confirmedBefore['memberships'] == $confirmedAfter['memberships'] &&
    $confirmedBefore['user']['password'] === $confirmedAfter['user']['password'], 'Recovery preserves all permissions and the canonical password');
check($confirmedAfter['challenges'][0]->completed_at !== null && $confirmedAfter['challenges'][0]->encrypted_secret === null &&
    $confirmedAfter['challenges'][0]->attempts === 1, 'Completion removes ciphertext and records one attempted confirmation');
check(count($confirmedAfter['events']) === 1 && $confirmedAfter['events'][0]->event === 'mfa_recovered', 'Recovery event commits with activation');
check($confirmedResult['fingerprint'] === app(SessionAuthentication::class)->fingerprint($confirmedUser->fresh()) &&
    $confirmedResult['fingerprint'] !== $confirmedChallenge->fingerprint, 'Final session proof is captured after new MFA and epoch within the transaction');
$storedCodes = $confirmedUser->fresh()->getAppAuthenticationRecoveryCodes();
foreach ($confirmedResult['recovery_codes'] as $index => $code) {
    check(Hash::check($code, $storedCodes[$index]), 'New recovery codes use the canonical password hasher');
    check(! str_contains(json_encode($confirmedAfter, JSON_THROW_ON_ERROR), $code), 'Recovery codes are not stored or audited in plaintext');
}
fails(fn () => $confirmRecovery->confirm($confirmedUser->id, 'operator-a', $confirmedChallenge->id, $confirmedSession, $confirmedCode), AccessDenied::class);
check(confirmationSnapshot($confirmedUser) == $confirmedAfter, 'Replay neither regenerates codes nor repeats the event or state transition');

$recoveryStage = 'confirmation contextual rejection';
foreach (['session', 'operator', 'challenge', 'password', 'revision', 'expired', 'foreign-active', 'foreign-inactive', 'inactive'] as $denial) {
    [$target, $challenge, $session] = confirmationTarget();
    $operator = 'operator-a';
    $challengeId = $challenge->id;
    if ($denial === 'session') {
        $session = hash('sha256', 'someone-else');
    }
    if ($denial === 'operator') {
        $operator = 'operator-b';
    }
    if ($denial === 'challenge') {
        $challengeId = $confirmedChallenge->id;
    }
    if ($denial === 'password') {
        DB::table('users')->where('id', $target->id)->update(['password' => Hash::make(Str::random(48))]);
    }
    if ($denial === 'revision') {
        DB::table('apollo_identity_mfa_recovery_states')->where('user_id', $target->id)->update(['revision' => 2]);
    }
    if ($denial === 'expired') {
        DB::statement("UPDATE apollo_identity_mfa_recovery_challenges SET issued_at = issued_at - interval '1 hour', expires_at = expires_at - interval '1 hour' WHERE user_id = ?", [$target->id]);
    }
    if (str_starts_with($denial, 'foreign-')) {
        membership($target, 'operations', ['operator_id' => 'operator-b', 'active' => $denial === 'foreign-active']);
    }
    if ($denial === 'inactive') {
        DB::table('users')->where('id', $target->id)->update(['is_active' => false]);
    }
    $before = confirmationSnapshot($target);
    $code = AppAuthentication::make()->getCurrentCode($target, Crypt::decryptString($challenge->encryptedSecret));
    fails(fn () => $confirmRecovery->confirm($target->id, $operator, $challengeId, $session, $code), AccessDenied::class);
    check(confirmationSnapshot($target) == $before, 'Contextual denial cannot change victim factors, attempt budget, permissions or audit');
}

$recoveryStage = 'confirmation persistent attempts';
[$budgetUser, $budgetChallenge, $budgetSession] = confirmationTarget();
$budgetBefore = confirmationSnapshot($budgetUser);
for ($attempt = 1; $attempt <= 5; $attempt++) {
    fails(fn () => app(MfaRecoveryChallengeConfirm::class)->confirm($budgetUser->id, 'operator-a', $budgetChallenge->id, $budgetSession, 'not-a-totp'), EnrollmentRejected::class);
    check(DB::table('apollo_identity_mfa_recovery_challenges')->where('id', $budgetChallenge->id)->value('attempts') === $attempt, 'An invalid code commits exactly one attempt across case instances');
}
$validBudgetCode = AppAuthentication::make()->getCurrentCode($budgetUser, Crypt::decryptString($budgetChallenge->encryptedSecret));
fails(fn () => $confirmRecovery->confirm($budgetUser->id, 'operator-a', $budgetChallenge->id, $budgetSession, $validBudgetCode), AccessDenied::class);
$budgetAfter = confirmationSnapshot($budgetUser);
check($budgetBefore['user'] === $budgetAfter['user'] && $budgetBefore['state'] == $budgetAfter['state'] &&
    $budgetAfter['events'] === [], 'Exhausted challenge cannot activate MFA or release pending');
fails(fn () => DB::table('apollo_identity_mfa_recovery_challenges')->where('id', $budgetChallenge->id)->update(['attempts' => 6]), QueryException::class);

[$retryUser, $retryChallenge, $retrySession] = confirmationTarget();
$retrySecret = Crypt::decryptString($retryChallenge->encryptedSecret);
$mfaForNegative = AppAuthentication::make()->codeWindow(1);
$invalidNumeric = null;
foreach (['000000', '111111', '222222', '333333'] as $candidate) {
    if (! $mfaForNegative->verifyCode($candidate, $retrySecret)) {
        $invalidNumeric = $candidate;
        break;
    }
}
check($invalidNumeric !== null, 'Numeric rejection has a real TOTP negative control');
fails(fn () => $confirmRecovery->confirm($retryUser->id, 'operator-a', $retryChallenge->id, $retrySession, $invalidNumeric), EnrollmentRejected::class);
$retryCode = AppAuthentication::make()->getCurrentCode($retryUser, $retrySecret);
$retryResult = $confirmRecovery->confirm($retryUser->id, 'operator-a', $retryChallenge->id, $retrySession, $retryCode);
check(count($retryResult['recovery_codes']) === 8 && DB::table('apollo_identity_mfa_recovery_challenges')->where('id', $retryChallenge->id)->value('attempts') === 2,
    'A corrected real TOTP can finish within the remaining persistent budget');

[$fifthUser, $fifthChallenge, $fifthSession] = confirmationTarget();
for ($attempt = 0; $attempt < 4; $attempt++) {
    fails(fn () => $confirmRecovery->confirm($fifthUser->id, 'operator-a', $fifthChallenge->id, $fifthSession, 'not-a-totp'), EnrollmentRejected::class);
}
$fifthCode = AppAuthentication::make()->getCurrentCode($fifthUser, Crypt::decryptString($fifthChallenge->encryptedSecret));
$fifthResult = $confirmRecovery->confirm($fifthUser->id, 'operator-a', $fifthChallenge->id, $fifthSession, $fifthCode);
check(count($fifthResult['recovery_codes']) === 8 && DB::table('apollo_identity_mfa_recovery_challenges')->where('id', $fifthChallenge->id)->value('attempts') === 5,
    'The final allowed attempt can activate with a valid real TOTP');

$recoveryStage = 'confirmation audit failure rollback';
[$rollbackUser, $rollbackChallenge, $rollbackSession] = confirmationTarget();
$rollbackBefore = confirmationSnapshot($rollbackUser);
DB::statement('ALTER TABLE apollo_identity_security_events ADD CONSTRAINT apollo_test_recovery_event_rollback CHECK (user_id <> '.$rollbackUser->id.')');
try {
    $code = AppAuthentication::make()->getCurrentCode($rollbackUser, Crypt::decryptString($rollbackChallenge->encryptedSecret));
    fails(fn () => $confirmRecovery->confirm($rollbackUser->id, 'operator-a', $rollbackChallenge->id, $rollbackSession, $code), QueryException::class);
    check(confirmationSnapshot($rollbackUser) == $rollbackBefore, 'Audit failure rolls back factors, attempt, final epoch, challenge completion and ciphertext erasure');
} finally {
    DB::statement('ALTER TABLE apollo_identity_security_events DROP CONSTRAINT apollo_test_recovery_event_rollback');
}
$restoredCode = AppAuthentication::make()->getCurrentCode($rollbackUser, Crypt::decryptString($rollbackChallenge->encryptedSecret));
$restoredResult = $confirmRecovery->confirm($rollbackUser->id, 'operator-a', $rollbackChallenge->id, $rollbackSession, $restoredCode);
check(count($restoredResult['recovery_codes']) === 8 && DB::table('apollo_identity_mfa_recovery_states')->where('user_id', $rollbackUser->id)->value('pending') === false,
    'Removing the audit failure restores a genuinely usable challenge, not just its snapshot');

$recoveryStage = 'confirmation concurrent activation';
require __DIR__.'/mfa-recovery-confirmation-lock.php';
echo "Apollo recovery confirmation PostgreSQL verified\n";
