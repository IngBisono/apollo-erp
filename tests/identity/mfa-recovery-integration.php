<?php

declare(strict_types=1);

use Apollo\Identity\Application\MfaRecoveryStore;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\MembershipConflict;
use Apollo\Identity\Domain\MfaRecoveryAuthorization;
use Apollo\Identity\Domain\MfaRecoveryGrant;
use Apollo\Identity\Domain\MfaRecoveryState;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

$recoveryStage = 'initial state and grant';
$recoveryStore = app(MfaRecoveryStore::class);
$recoveryTarget = user();
$recoveryStart = gmdate('c', time() - 60);
membership($recoveryTarget, 'reservations', ['starts_at' => $recoveryStart]);
$recoveryNow = new DateTimeImmutable('now', new DateTimeZone('America/Santo_Domingo'));
// Preserve subsecond offsets even when PostgreSQL renders the business timezone.
$recoveryNow = $recoveryNow->setTime((int) $recoveryNow->format('H'), (int) $recoveryNow->format('i'), (int) $recoveryNow->format('s'), 123456);
$recoveryToken = bin2hex(random_bytes(32));
$recoveryAuthorization = new MfaRecoveryAuthorization((string) Str::uuid(), $recoveryTarget->id, 0,
    'Synthetic personal identity verification', 'SYNTHETIC-ONLY');
check($recoveryStore->state($recoveryTarget->id)->revision === 0, 'No duplicated canonical identity when recovery has never started');
fails(fn () => $recoveryStore->saveState(new MfaRecoveryState($recoveryTarget->id, 1, true), 0), RuntimeException::class);
DB::statement("SET TIME ZONE 'America/Santo_Domingo'");
$recoveryStore->atomic('operator-a', [$admin->id, $recoveryTarget->id], function () use ($recoveryStore, $recoveryTarget, $recoveryNow, $recoveryToken, $recoveryAuthorization, $admin, $adminId): array {
    check($recoveryStore->exclusiveUser($recoveryTarget->id, 'operator-a', $recoveryNow), 'Own current canonical account is eligible');
    fails(fn () => $recoveryStore->exclusiveUser($recoveryTarget->id, 'operator-b', $recoveryNow), RuntimeException::class);
    $state = $recoveryStore->state($recoveryTarget->id)->begin();
    $recoveryStore->saveState($state, 0);
    $grant = MfaRecoveryGrant::issue($recoveryTarget->id, 'operator-a', $state->revision, $recoveryToken, $recoveryNow);
    $recoveryStore->saveGrant($grant, $recoveryAuthorization, $admin->id, $adminId);
    check($recoveryStore->grant($recoveryTarget->id, 'operator-a', 1) == $grant, 'Grant roundtrip preserves exact issued/expires instants');
    fails(fn () => $recoveryStore->saveState($state, 0), MembershipConflict::class);
    fails(fn () => $recoveryStore->grant($recoveryTarget->id, 'operator-b', 1), RuntimeException::class);

    return [];
});
$recoveryStage = 'receipt and timestamp precision';
$recoveryReceipt = $recoveryStore->previous($recoveryAuthorization->operationId, 'operator-a');
check($recoveryReceipt === ['actor_user_id' => $admin->id, 'fingerprint' => $recoveryAuthorization->fingerprint('operator-a'),
    'user_id'                               => $recoveryTarget->id, 'revision' => 1], 'Replay receipt has only actor and intent metadata');
check($recoveryStore->previous($recoveryAuthorization->operationId, 'operator-b') === null, 'Foreign operator cannot retrieve the receipt');
$recoveryRow = DB::table('apollo_identity_mfa_recovery_grants')->where('operation_id', $recoveryAuthorization->operationId)->first();
check($recoveryRow->token_hash === hash('sha256', $recoveryToken) && ! str_contains(json_encode($recoveryRow, JSON_THROW_ON_ERROR), $recoveryToken), 'Only token digest is persisted');
check((new DateTimeImmutable($recoveryRow->issued_at))->format('u') === '123456', 'PostgreSQL keeps microseconds');

// Expired, inactive or unknown foreign history is still shared canonical ownership.
$recoveryStage = 'exclusive account ownership';
foreach ([[], ['active' => false], ['active' => false, 'package_version' => 99, 'profile' => 'unknown',
    'ends_at'                                => gmdate('c', time() - 3600)]] as $foreignOverride) {
    $shared = user();
    membership($shared, 'reservations', ['starts_at' => $recoveryStart]);
    $recoveryStore->atomic('operator-a', [$shared->id], function () use ($recoveryStore, $shared, $recoveryNow): array {
        check($recoveryStore->exclusiveUser($shared->id, 'operator-a', $recoveryNow), 'Foreign-history negative check has an eligible positive control');

        return [];
    });
    membership($shared, 'operations', ['operator_id' => 'operator-b', 'starts_at' => $recoveryStart, ...$foreignOverride]);
    $recoveryStore->atomic('operator-a', [$shared->id], function () use ($recoveryStore, $shared, $recoveryNow): array {
        check(! $recoveryStore->exclusiveUser($shared->id, 'operator-a', $recoveryNow), 'All foreign history denies recovery');

        return [];
    });
    fails(fn () => $recoveryStore->atomic('operator-a', [$admin->id, $shared->id], function () use ($recoveryStore, $shared, $recoveryNow, $admin, $adminId): array {
        $recoveryStore->saveState($recoveryStore->state($shared->id)->begin(), 0);
        $authorization = new MfaRecoveryAuthorization((string) Str::uuid(), $shared->id, 0, 'Synthetic shared account rejected', 'SYNTHETIC-ONLY');
        $recoveryStore->saveGrant(MfaRecoveryGrant::issue($shared->id, 'operator-a', 1, bin2hex(random_bytes(32)), $recoveryNow), $authorization, $admin->id, $adminId);

        return [];
    }), AccessDenied::class);
    check($recoveryStore->state($shared->id)->revision === 0, 'Rejected shared-account authorization leaves no recovery state');
}
$inactive = user();
fails(fn () => DB::table('apollo_identity_mfa_recovery_states')->insert(['user_id' => $inactive->id, 'revision' => 0, 'pending' => false]), QueryException::class);
membership($inactive, 'reservations', ['active' => false, 'starts_at' => $recoveryStart]);
$recoveryStore->atomic('operator-a', [$inactive->id], function () use ($recoveryStore, $inactive, $recoveryNow): array {
    check(! $recoveryStore->exclusiveUser($inactive->id, 'operator-a', $recoveryNow), 'No current own membership is ineligible');

    return [];
});
DB::table('users')->where('id', $inactive->id)->update(['is_active' => false]);
membership($inactive, 'reservations', ['starts_at' => $recoveryStart]);
$recoveryStore->atomic('operator-a', [$inactive->id], function () use ($recoveryStore, $inactive, $recoveryNow): array {
    check(! $recoveryStore->exclusiveUser($inactive->id, 'operator-a', $recoveryNow), 'Disabled canonical account is ineligible');

    return [];
});

// A persistence/audit constraint failure rolls back both the epoch and grant.
$recoveryStage = 'atomic authorization rollback';
$recoveryFailure = user();
membership($recoveryFailure, 'reservations', ['starts_at' => $recoveryStart]);
$failedCommand = new MfaRecoveryAuthorization((string) Str::uuid(), $recoveryFailure->id, 0, 'Force recovery atomic failure', 'SYNTHETIC-ONLY');
DB::statement("ALTER TABLE apollo_identity_mfa_recovery_grants ADD CONSTRAINT apollo_recovery_audit_failure CHECK (reason <> 'Force recovery atomic failure')");
fails(fn () => $recoveryStore->atomic('operator-a', [$admin->id, $recoveryFailure->id], function () use ($recoveryStore, $recoveryFailure, $failedCommand, $recoveryNow, $admin, $adminId): array {
    $state = $recoveryStore->state($recoveryFailure->id)->begin();
    $recoveryStore->saveState($state, 0);
    $recoveryStore->saveGrant(MfaRecoveryGrant::issue($recoveryFailure->id, 'operator-a', 1, bin2hex(random_bytes(32)), $recoveryNow), $failedCommand, $admin->id, $adminId);

    return [];
}), QueryException::class);
check($recoveryStore->state($recoveryFailure->id)->revision === 0 && $recoveryStore->previous($failedCommand->operationId, 'operator-a') === null, 'Failure leaves no recovery epoch or receipt');
DB::statement('ALTER TABLE apollo_identity_mfa_recovery_grants DROP CONSTRAINT apollo_recovery_audit_failure');

// Authorization may have been valid before a foreign membership was added.
$recoveryStage = 'late foreign membership';
$lateForeign = membership($recoveryTarget, 'operations', ['operator_id' => 'operator-b', 'active' => false, 'starts_at' => $recoveryStart]);
$recoveryStore->atomic('operator-a', [$recoveryTarget->id], function () use ($recoveryStore, $recoveryTarget, $recoveryToken, $recoveryNow): array {
    $grant = $recoveryStore->grant($recoveryTarget->id, 'operator-a', 1);
    fails(fn () => $recoveryStore->consumeGrant($grant->consume($recoveryToken, $recoveryTarget->id, 'operator-a', 1, $recoveryNow->modify('+1 second'))), AccessDenied::class);
    check($recoveryStore->grant($recoveryTarget->id, 'operator-a', 1)->consumedAt === null, 'Foreign history added later does not burn the grant');

    return [];
});
DB::table('apollo_identity_memberships')->where('id', $lateForeign)->delete();
// Consumption and a future challenge must share this transaction: failure cannot burn the token.
$recoveryStage = 'atomic consumption rollback';
fails(fn () => $recoveryStore->atomic('operator-a', [$recoveryTarget->id], function () use ($recoveryStore, $recoveryTarget, $recoveryToken, $recoveryNow): array {
    $grant = $recoveryStore->grant($recoveryTarget->id, 'operator-a', 1);
    $recoveryStore->consumeGrant($grant->consume($recoveryToken, $recoveryTarget->id, 'operator-a', 1, $recoveryNow->modify('+1 second')));
    DB::table('apollo_identity_mfa_recovery_states')->where('user_id', $recoveryTarget->id)->update(['revision' => -1]);

    return [];
}), QueryException::class);
$recoveryStore->atomic('operator-a', [$recoveryTarget->id], function () use ($recoveryStore, $recoveryTarget, $recoveryToken, $recoveryNow): array {
    $grant = $recoveryStore->grant($recoveryTarget->id, 'operator-a', 1);
    check($grant->consumedAt === null, 'Transaction failure rolls back consumption');
    fails(fn () => $grant->consume(str_repeat('0', 64), $recoveryTarget->id, 'operator-a', 1, $recoveryNow->modify('+1 second')), AccessDenied::class);
    fails(fn () => $grant->consume($recoveryToken, $recoveryTarget->id, 'operator-a', 1, $recoveryNow->modify('+600 seconds')), AccessDenied::class);
    $forged = new MfaRecoveryGrant($recoveryTarget->id, 'operator-a', 1, str_repeat('0', 64), $grant->issuedAt, $grant->expiresAt, $recoveryNow->modify('+1 second'));
    fails(fn () => $recoveryStore->consumeGrant($forged), MembershipConflict::class);

    return [];
});
$recoveryStage = 'concurrent consumption';
require __DIR__.'/mfa-recovery-lock.php';
$recoveryStage = 'completion epoch';
$recoveryStore->atomic('operator-a', [$recoveryTarget->id], function () use ($recoveryStore, $recoveryTarget, $recoveryNow, $recoveryToken): array {
    $grant = $recoveryStore->grant($recoveryTarget->id, 'operator-a', 1);
    check($grant->consumedAt !== null, 'Concurrent test commits exactly one consumption');
    fails(fn () => $grant->consume($recoveryToken, $recoveryTarget->id, 'operator-a', 1, $recoveryNow->modify('+2 seconds')), AccessDenied::class);
    $recoveryStore->saveState($recoveryStore->state($recoveryTarget->id)->finish(), 1);
    check(! $recoveryStore->state($recoveryTarget->id)->pending && $recoveryStore->state($recoveryTarget->id)->revision === 2, 'Completion advances the fencing epoch');
    fails(fn () => $recoveryStore->consumeGrant($grant), MembershipConflict::class);

    return [];
});
DB::statement("SET TIME ZONE 'UTC'");
require __DIR__.'/mfa-recovery-authentication.php';
require __DIR__.'/mfa-recovery-authorization.php';
require __DIR__.'/mfa-recovery-challenge-integration.php';
require __DIR__.'/mfa-recovery-confirmation-integration.php';
echo "Apollo MFA recovery persistence verified\n";
