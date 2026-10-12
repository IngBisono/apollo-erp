<?php

declare(strict_types=1);

use Apollo\Identity\Application\MfaRecoveryChallengeFactory;
use Apollo\Identity\Application\MfaRecoveryChallengeStart;
use Apollo\Identity\Application\MfaRecoveryStore;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\MfaRecoveryChallenge;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

function challengeTarget(): array
{
    global $admin, $adminId;
    [$target, $password] = personalTarget();
    [$case] = personalAuthorizationCase($admin);
    $receipt = $case->authorize($admin->id, 'operator-a', $adminId, personalCommand($target));

    return [$target, $password, $receipt['authorization_token']];
}

$recoveryStage = 'challenge begin positive control';
$challengeStart = app(MfaRecoveryChallengeStart::class);
[$challengeUser, $challengePassword, $challengeToken] = challengeTarget();
$challengeBefore = personalSnapshot($challengeUser);
$challengeSessionHash = hash('sha256', 'synthetic-trusted-session');
$startedChallenge = $challengeStart->start($challengeUser->id, 'operator-a', $challengePassword, $challengeToken, $challengeSessionHash);
$challengeRow = DB::table('apollo_identity_mfa_recovery_challenges')->where('id', $startedChallenge->id)->first();
check($challengeRow !== null && $challengeRow->encrypted_secret === $startedChallenge->encryptedSecret, 'Only committed challenge is returned');
$plainChallengeSecret = Crypt::decryptString($challengeRow->encrypted_secret);
check(preg_match('/^[A-Z2-7]+$/D', $plainChallengeSecret) === 1 && strlen($plainChallengeSecret) >= 16, 'Canonical generator produces a valid encrypted TOTP secret');
check(! str_contains(json_encode($challengeRow, JSON_THROW_ON_ERROR), $plainChallengeSecret) &&
    ! str_contains(json_encode($challengeRow, JSON_THROW_ON_ERROR), $challengeToken), 'Neither grant nor TOTP secret is persisted in plaintext');
$challengeAfter = personalSnapshot($challengeUser);
check($challengeBefore['user'] === $challengeAfter['user'] && $challengeBefore['memberships'] == $challengeAfter['memberships'] &&
    $challengeBefore['state'] == $challengeAfter['state'], 'Beginning enrollment neither activates MFA nor changes permissions or pending epoch');
check(new DateTimeImmutable($challengeAfter['grants'][0]->consumed_at) == $startedChallenge->issuedAt, 'Challenge and consumed grant share the fresh transaction instant');
$recoveryStore->atomic('operator-a', [$challengeUser->id], function () use ($recoveryStore, $startedChallenge, $challengeUser): array {
    $stored = $recoveryStore->challenge($challengeUser->id, 'operator-a', 1);
    check($stored == $startedChallenge, 'Challenge roundtrip preserves ciphertext, context and microsecond instants');
    $stored->requireUsable($challengeUser->id, 'operator-a', 1, $stored->sessionHash, $stored->fingerprint, $stored->issuedAt);
    fails(fn () => $stored->requireUsable($challengeUser->id, 'operator-a', 1, hash('sha256', 'other-session'), $stored->fingerprint, $stored->issuedAt), AccessDenied::class);
    fails(fn () => $stored->requireUsable($challengeUser->id, 'operator-a', 1, $stored->sessionHash, hash('sha256', 'other-password'), $stored->issuedAt), AccessDenied::class);

    return [];
});
fails(fn () => $challengeStart->start($challengeUser->id, 'operator-a', $challengePassword, $challengeToken, $challengeSessionHash), AccessDenied::class);
check(DB::table('apollo_identity_mfa_recovery_challenges')->where('user_id', $challengeUser->id)->count() === 1, 'Replay cannot recreate or extend a challenge');
fails(fn () => DB::table('apollo_identity_mfa_recovery_challenges')->insert([
    ...(array) $challengeRow, 'id' => (string) Str::uuid(),
]), QueryException::class);
fails(fn () => DB::table('apollo_identity_mfa_recovery_challenges')->insert([
    ...(array) $challengeRow, 'id' => (string) Str::uuid(), 'revision' => 999,
]), QueryException::class);
fails(fn () => DB::table('apollo_identity_mfa_recovery_challenges')->where('id', $startedChallenge->id)
    ->update(['expires_at' => $startedChallenge->expiresAt->modify('+1 second')->format('Y-m-d H:i:s.uP')]), QueryException::class);

$recoveryStage = 'challenge time captured after password verification';
[$clockUser, $clockPassword, $clockToken] = challengeTarget();
$slowFactory = new class(app(MfaRecoveryChallengeFactory::class)) implements MfaRecoveryChallengeFactory
{
    public ?DateTimeImmutable $validatedAt = null;

    public function __construct(private readonly MfaRecoveryChallengeFactory $canonical) {}

    public function requirePassword(int $userId, string $operatorId, #[SensitiveParameter] string $password): void
    {
        $this->canonical->requirePassword($userId, $operatorId, $password);
        usleep(150000);
        $this->validatedAt = new DateTimeImmutable;
    }

    public function create(int $userId, string $operatorId, int $revision, string $sessionHash, DateTimeImmutable $now): MfaRecoveryChallenge
    {
        return $this->canonical->create($userId, $operatorId, $revision, $sessionHash, $now);
    }
};
$freshClock = (new MfaRecoveryChallengeStart(app(MfaRecoveryStore::class), $slowFactory))
    ->start($clockUser->id, 'operator-a', $clockPassword, $clockToken, $challengeSessionHash);
check($slowFactory->validatedAt !== null && $freshClock->issuedAt >= $slowFactory->validatedAt, 'Password validation latency cannot retain an earlier challenge or consumption time');

$recoveryStage = 'challenge begin negative controls';
foreach (['password', 'token', 'operator', 'not-pending', 'old-revision', 'expired', 'foreign-active', 'foreign-inactive', 'invalid-session'] as $denial) {
    [$target, $password, $token] = challengeTarget();
    $operator = 'operator-a';
    $sessionHash = $challengeSessionHash;
    if ($denial === 'password') {
        $password = Str::random(48);
    }
    if ($denial === 'token') {
        $token = $challengeToken;
    }
    if ($denial === 'operator') {
        $operator = 'operator-b';
    }
    if ($denial === 'not-pending') {
        DB::table('apollo_identity_mfa_recovery_states')->where('user_id', $target->id)->update(['pending' => false]);
    }
    if ($denial === 'old-revision') {
        DB::table('apollo_identity_mfa_recovery_states')->where('user_id', $target->id)->update(['revision' => 2]);
    }
    if ($denial === 'expired') {
        DB::statement("UPDATE apollo_identity_mfa_recovery_grants SET issued_at = issued_at - interval '1 hour', expires_at = expires_at - interval '1 hour' WHERE user_id = ?", [$target->id]);
    }
    if (str_starts_with($denial, 'foreign-')) {
        membership($target, 'operations', ['operator_id' => 'operator-b', 'active' => $denial === 'foreign-active']);
    }
    if ($denial === 'invalid-session') {
        $sessionHash = 'not-a-trusted-session-digest';
    }
    $before = personalSnapshot($target);
    fails(fn () => $challengeStart->start($target->id, $operator, $password, $token, $sessionHash), AccessDenied::class);
    check(personalSnapshot($target) == $before && ! DB::table('apollo_identity_mfa_recovery_challenges')->where('user_id', $target->id)->exists(), 'Rejected enrollment leaves token, account, permissions and audit unchanged');
}

$recoveryStage = 'challenge insertion rollback';
[$target, $password, $token] = challengeTarget();
$before = personalSnapshot($target);
DB::statement('ALTER TABLE apollo_identity_mfa_recovery_challenges ADD CONSTRAINT apollo_test_challenge_rollback CHECK (user_id <> '.$target->id.')');
try {
    fails(fn () => $challengeStart->start($target->id, 'operator-a', $password, $token, $challengeSessionHash), QueryException::class);
    check(personalSnapshot($target) == $before && ! DB::table('apollo_identity_mfa_recovery_challenges')->where('user_id', $target->id)->exists(), 'Failed challenge persistence rolls back grant consumption without lifting the pending fence');
} finally {
    DB::statement('ALTER TABLE apollo_identity_mfa_recovery_challenges DROP CONSTRAINT apollo_test_challenge_rollback');
}
$retryChallenge = $challengeStart->start($target->id, 'operator-a', $password, $token, $challengeSessionHash);
check($retryChallenge->targetUserId === $target->id, 'Rollback positive control retains a usable grant');

$recoveryStage = 'challenge ciphertext expiration cleanup';
$metadata = DB::table('apollo_identity_mfa_recovery_challenges')->where('id', $retryChallenge->id)->first();
$unchangedAccount = personalSnapshot($target);
$recoveryStore->pruneChallenges('operator-b', $retryChallenge->expiresAt);
check(DB::table('apollo_identity_mfa_recovery_challenges')->where('id', $retryChallenge->id)->value('encrypted_secret') !== null, 'Cleanup cannot touch another operator');
$recoveryStore->pruneChallenges('operator-a', $retryChallenge->issuedAt);
check(DB::table('apollo_identity_mfa_recovery_challenges')->where('id', $retryChallenge->id)->value('encrypted_secret') !== null, 'Cleanup retains a currently usable challenge');
$recoveryStore->pruneChallenges('operator-a', $retryChallenge->expiresAt);
$pruned = DB::table('apollo_identity_mfa_recovery_challenges')->where('id', $retryChallenge->id)->first();
check($pruned->encrypted_secret === null && array_diff_key((array) $pruned, ['encrypted_secret' => true]) ===
    array_diff_key((array) $metadata, ['encrypted_secret' => true]), 'Expiration erases only encrypted secret, preserving security metadata');
check(personalSnapshot($target) == $unchangedAccount, 'Cleanup does not remove users, pending state, grants or permissions');
$recoveryStore->atomic('operator-a', [$target->id], function () use ($recoveryStore, $target): array {
    check($recoveryStore->challenge($target->id, 'operator-a', 1) === null, 'Erased ciphertext is never returned as a usable challenge');

    return [];
});

DB::table('apollo_identity_mfa_recovery_challenges')->where('id', $freshClock->id)
    ->update(['completed_at' => $freshClock->issuedAt->format('Y-m-d H:i:s.uP')]);
$recoveryStore->pruneChallenges('operator-a', $freshClock->issuedAt);
check(DB::table('apollo_identity_mfa_recovery_challenges')->where('id', $freshClock->id)->value('encrypted_secret') === null, 'Completed challenge ciphertext can be erased before expiry');

$recoveryStage = 'challenge concurrent begin';
require __DIR__.'/mfa-recovery-challenge-lock.php';

echo "Apollo recovery challenge PostgreSQL verified\n";
