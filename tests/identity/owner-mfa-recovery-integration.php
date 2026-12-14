<?php

declare(strict_types=1);

use Apollo\Identity\Application\MembershipAdministrationStore;
use Apollo\Identity\Application\MfaRecoveryStore;
use Apollo\Identity\Application\OwnerMfaRecovery;
use Apollo\Identity\Application\OwnerMfaRecoveryAuthority;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\MembershipConflict;
use Apollo\Identity\Domain\MfaRecoveryAuthorization;
use Apollo\Identity\Domain\MfaRecoveryGrant;
use Apollo\Identity\Domain\OwnerMfaRecoveryActor;
use Apollo\Identity\Infrastructure\CanonicalMfaRecoveryRevocation;
use Apollo\Identity\Infrastructure\PostgresOwnerMfaRecoveryStore;
use Filament\Auth\MultiFactor\App\AppAuthentication;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Webkul\Security\Models\User;

// Real PostgreSQL persistence/revocation, but this authority deliberately proves no OS or binding.
final class OwnerPersistenceAuthority implements OwnerMfaRecoveryAuthority
{
    public function __construct(public OwnerMfaRecoveryActor $actor) {}

    public function current(): OwnerMfaRecoveryActor
    {
        return clone $this->actor;
    }
}

$ownerOperator = 'operator-owner-test';
$ownerFixtureUserIds = [];
$ownerFixtureMembershipIds = [];

function ownerPersistenceActor(array $overrides = []): OwnerMfaRecoveryActor
{
    global $ownerOperator;

    return new OwnerMfaRecoveryActor(...array_replace(['operatorId' => $ownerOperator,
        'installationId'                                            => '77777777-7777-4777-8777-777777777777',
        'principalId'                                               => 'unix:1001', 'ownerReference' => 'SYNTHETIC-PERSISTENCE-OWNER'], $overrides));
}

function ownerPersistenceCommand(User $target, int $revision = 0, array $overrides = []): MfaRecoveryAuthorization
{
    return new MfaRecoveryAuthorization(...array_replace(['operationId' => (string) Str::uuid(),
        'targetUserId'                                                  => (int) $target->id, 'expectedRevision' => $revision,
        'reason'                                                        => 'Synthetic personally verified owner rescue', 'evidenceReference' => 'SYNTHETIC-OWNER-PERSISTENCE'], $overrides));
}

function ownerPersistenceTarget(string $profile = 'administrator'): User
{
    global $ownerOperator, $ownerFixtureUserIds, $ownerFixtureMembershipIds;

    $target = user();
    $ownerFixtureUserIds[] = (int) $target->id;
    $target->forceFill(['name'              => 'Synthetic owner recovery user', 'password' => Hash::make(Str::random(48)),
        'app_authentication_recovery_codes' => [Hash::make('synthetic-owner-old-code')],
        'remember_token'                    => Str::random(60)])->saveQuietly();
    $ownerFixtureMembershipIds[] = membership($target, $profile, ['operator_id' => $ownerOperator]);
    DB::table('sessions')->insert(['id' => Str::random(40), 'user_id' => $target->id,
        'payload'                       => base64_encode(serialize([])), 'last_activity' => time()]);

    return $target;
}

function ownerPersistenceSnapshot(User $target): array
{
    return ['user'    => DB::table('users')->where('id', $target->id)->first(),
        'state'       => DB::table('apollo_identity_mfa_recovery_states')->where('user_id', $target->id)->get()->all(),
        'grants'      => DB::table('apollo_identity_mfa_recovery_grants')->where('user_id', $target->id)->orderBy('revision')->get()->all(),
        'sessions'    => DB::table('sessions')->where('user_id', $target->id)->orderBy('id')->get()->all(),
        'memberships' => DB::table('apollo_identity_memberships')->where('user_id', $target->id)->orderBy('id')->get()->all(),
        'events'      => DB::table('apollo_identity_security_events')->where('user_id', $target->id)->orderBy('id')->get()->all()];
}

function ownerPersistenceReseedFactors(User $target): void
{
    $target->forceFill(['app_authentication_secret' => AppAuthentication::make()->generateSecret(),
        'app_authentication_recovery_codes'         => [Hash::make('synthetic-owner-rollback-code')],
        'remember_token'                            => Str::random(60)])->saveQuietly();
    DB::table('sessions')->insert(['id' => Str::random(40), 'user_id' => $target->id,
        'payload'                       => base64_encode(serialize([])), 'last_activity' => time()]);
    $before = ownerPersistenceSnapshot($target);
    check($before['user']->app_authentication_secret !== null &&
        $before['user']->app_authentication_recovery_codes !== null && $before['user']->remember_token !== null &&
        $before['sessions'] !== [], 'Rollback control starts with actual factors and sessions');
}

$recoveryStage = 'owner actor migration registration';
check(Schema::hasColumn('apollo_identity_mfa_recovery_grants', 'actor_kind'), 'Owner actor migration registered');
$ownerCanonicalRecovery = app(MfaRecoveryStore::class);
$ownerStore = new PostgresOwnerMfaRecoveryStore(DB::connection(), app(MembershipAdministrationStore::class), $ownerCanonicalRecovery);
$ownerActor = ownerPersistenceActor();
$ownerAuthority = new OwnerPersistenceAuthority($ownerActor);
$ownerCase = new OwnerMfaRecovery($ownerAuthority, $ownerStore, new CanonicalMfaRecoveryRevocation(DB::connection()));
$ownerActorMigration = require $root.'/modules/Apollo/Identity/database/migrations/2026_10_14_000001_add_owner_mfa_recovery_actor.php';
$legacyOwnerRows = DB::table('apollo_identity_mfa_recovery_grants')->orderBy('operation_id')->get()->all();
foreach ($legacyOwnerRows as $legacyOwnerRow) {
    check($legacyOwnerRow->actor_kind === 'http_administrator' && $legacyOwnerRow->actor_user_id !== null &&
        $legacyOwnerRow->actor_membership_id !== null && $legacyOwnerRow->owner_principal_id === null &&
        $legacyOwnerRow->owner_reference === null && $legacyOwnerRow->owner_installation_id === null, 'Legacy HTTP provenance stays intact');
}

$recoveryStage = 'owner actor real legacy upgrade';
$ownerActorMigration->down();
$beforeOwnerUpgrade = DB::table('apollo_identity_mfa_recovery_grants')->orderBy('operation_id')->get()->all();
$expectedLegacyRows = array_map(function (object $row): object {
    $legacy = clone $row;
    unset($legacy->actor_kind, $legacy->owner_principal_id, $legacy->owner_reference, $legacy->owner_installation_id);

    return $legacy;
}, $legacyOwnerRows);
check($beforeOwnerUpgrade !== [] && $beforeOwnerUpgrade == $expectedLegacyRows, 'Safe downgrade preserves existing HTTP history fields exactly');
$ownerActorMigration->up();
check(DB::table('apollo_identity_mfa_recovery_grants')->orderBy('operation_id')->get()->all() == $legacyOwnerRows,
    'Real upgrade defaults existing history to HTTP without changing its account, actor, token digest or constance');

try {
    $recoveryStage = 'owner authorization positive control';
    $ownerTarget = ownerPersistenceTarget();
    $ownerMembershipId = DB::table('apollo_identity_memberships')->where('operator_id', $ownerOperator)->where('user_id', $ownerTarget->id)->sole()->id;
    $ownerCommand = ownerPersistenceCommand($ownerTarget);
    $ownerBefore = ownerPersistenceSnapshot($ownerTarget);
    $ownerReceipt = $ownerCase->authorize($ownerCommand);
    $ownerAfter = ownerPersistenceSnapshot($ownerTarget);
    check($ownerReceipt['user_id'] === $ownerTarget->id && $ownerReceipt['revision'] === 1 && ! $ownerReceipt['replayed'], 'Owner receipt has committed canonical identity');
    check($ownerAfter['user']->password === $ownerBefore['user']->password && $ownerAfter['memberships'] == $ownerBefore['memberships'], 'Owner rescue preserves password and permissions');
    check($ownerAfter['user']->app_authentication_secret === null && $ownerAfter['user']->app_authentication_recovery_codes === null &&
        $ownerAfter['sessions'] === [] && $ownerBefore['sessions'] !== [], 'Canonical factors and actual sessions are revoked');
    check($ownerCanonicalRecovery->state($ownerTarget->id)->pending && $ownerCanonicalRecovery->state($ownerTarget->id)->revision === 1, 'Actual pending epoch is advanced');
    $ownerRow = DB::table('apollo_identity_mfa_recovery_grants')->where('operation_id', $ownerCommand->operationId)->sole();
    check($ownerRow->actor_kind === 'local_owner' && $ownerRow->actor_user_id === null && $ownerRow->actor_membership_id === null &&
        $ownerRow->owner_principal_id === $ownerActor->principalId && $ownerRow->owner_reference === $ownerActor->ownerReference &&
        $ownerRow->owner_installation_id === $ownerActor->installationId && $ownerRow->fingerprint === $ownerActor->fingerprint($ownerCommand), 'Owner provenance is not beneficiary impersonation');
    check($ownerRow->reason === $ownerCommand->reason && $ownerRow->evidence_reference === $ownerCommand->evidenceReference, 'Constance is committed with revocation');
    check($ownerRow->token_hash === hash('sha256', $ownerReceipt['authorization_token']) &&
        ! str_contains(json_encode($ownerAfter, JSON_THROW_ON_ERROR), $ownerReceipt['authorization_token']), 'Only token digest in state and audit');
    check(new DateTimeImmutable($ownerReceipt['expires_at']) == new DateTimeImmutable($ownerRow->expires_at), 'Committed exact expiry');
    $ownerStore->atomic($ownerOperator, $ownerTarget->id, function () use ($ownerStore, $ownerTarget, $ownerReceipt, $ownerOperator): array {
        $grant = $ownerStore->grant($ownerTarget->id, $ownerOperator, 1);
        check($grant instanceof MfaRecoveryGrant && $grant->expiresAt->getTimestamp() - $grant->issuedAt->getTimestamp() === 600, 'Same canonical grant and ten-minute TTL');
        $grant->requireUsable($ownerReceipt['authorization_token'], $ownerTarget->id, $ownerOperator, 1, $grant->issuedAt);

        return [];
    });
    fails(fn () => $ownerStore->saveState($ownerCanonicalRecovery->state($ownerTarget->id)->begin(), 1), RuntimeException::class);
    fails(fn () => $ownerCanonicalRecovery->previous($ownerCommand->operationId, $ownerOperator), MembershipConflict::class);

    $recoveryStage = 'owner receipt reconciliation and cross actor controls';
    check($ownerCase->authorize($ownerCommand) === [...$ownerReceipt, 'authorization_token' => null, 'replayed' => true], 'Owner replay cannot reveal or regenerate token');
    check(ownerPersistenceSnapshot($ownerTarget) == $ownerAfter, 'Replay leaves factors, sessions, grant and audit unchanged');
    foreach ([['principalId' => 'unix:1002'], ['installationId'                                               => '88888888-8888-4888-8888-888888888888'],
        ['operatorId'                                           => 'operator-owner-other'], ['ownerReference' => 'DIFFERENT-OWNER']] as $change) {
        $ownerAuthority->actor = ownerPersistenceActor($change);
        fails(fn () => $ownerCase->authorize($ownerCommand), MembershipConflict::class);
        check(ownerPersistenceSnapshot($ownerTarget) == $ownerAfter, 'Cross authority receipt denial cannot mutate target');
    }
    $ownerAuthority->actor = $ownerActor;
    fails(fn () => $ownerCase->authorize(ownerPersistenceCommand($ownerTarget, 0, [
        'operationId' => $ownerCommand->operationId, 'reason' => 'Changed constance'])), MembershipConflict::class);

    $duplicateOwnerMembership = membership($ownerTarget, 'administrator', ['operator_id' => $ownerOperator]);
    $ownerFixtureMembershipIds[] = $duplicateOwnerMembership;
    try {
        $ownerStore->atomic($ownerOperator, $ownerTarget->id, function () use ($ownerStore, $ownerTarget, $ownerOperator): array {
            check($ownerStore->soleAdministrator($ownerTarget->id, $ownerOperator, new DateTimeImmutable), 'Multiple global memberships still count one administrator identity');

            return [];
        });
    } finally {
        DB::table('apollo_identity_memberships')->where('id', $duplicateOwnerMembership)->where('user_id', $ownerTarget->id)->delete();
    }

    $recoveryStage = 'owner eligibility negative controls';
    foreach ([['active' => false], ['branch_id'                                            => 'branch-a'], ['profile' => 'finance'], ['package_version' => 99],
        ['starts_at'                            => gmdate('c', time() + 3600)], ['ends_at' => gmdate('c', time() - 1)]] as $change) {
        $membershipBefore = (array) DB::table('apollo_identity_memberships')->where('id', $ownerMembershipId)->sole();
        try {
            DB::table('apollo_identity_memberships')->where('id', $ownerMembershipId)->update($change);
            $denialBefore = ownerPersistenceSnapshot($ownerTarget);
            fails(fn () => $ownerCase->authorize(ownerPersistenceCommand($ownerTarget, 1)), AccessDenied::class);
            check(ownerPersistenceSnapshot($ownerTarget) == $denialBefore, 'Current package, branch and vigency denial preserves all account data');
        } finally {
            DB::table('apollo_identity_memberships')->where('id', $ownerMembershipId)->update($membershipBefore);
        }
    }
    foreach ([['is_active' => false], ['deleted_at' => gmdate('c')]] as $change) {
        try {
            DB::table('users')->where('id', $ownerTarget->id)->update($change);
            $denialBefore = ownerPersistenceSnapshot($ownerTarget);
            fails(fn () => $ownerCase->authorize(ownerPersistenceCommand($ownerTarget, 1)), AccessDenied::class);
            check(ownerPersistenceSnapshot($ownerTarget) == $denialBefore, 'Inactive/deleted canonical account stays unchanged');
        } finally {
            DB::table('users')->where('id', $ownerTarget->id)->update(['is_active' => true, 'deleted_at' => null]);
        }
    }
    foreach ([true, false] as $active) {
        $foreign = membership($ownerTarget, 'operations', ['operator_id' => 'operator-owner-foreign', 'active' => $active]);
        $ownerFixtureMembershipIds[] = $foreign;
        try {
            $denialBefore = ownerPersistenceSnapshot($ownerTarget);
            fails(fn () => $ownerCase->authorize(ownerPersistenceCommand($ownerTarget, 1)), AccessDenied::class);
            check(ownerPersistenceSnapshot($ownerTarget) == $denialBefore, 'Foreign active/inactive history never permits new recovery');
            check($ownerCase->authorize($ownerCommand)['authorization_token'] === null, 'Own historical metadata stays reconcilable after a foreign link');
        } finally {
            DB::table('apollo_identity_memberships')->where('id', $foreign)->where('user_id', $ownerTarget->id)->delete();
        }
    }
    $secondOwnerAdmin = ownerPersistenceTarget();
    $secondOwnerMembership = DB::table('apollo_identity_memberships')->where('operator_id', $ownerOperator)->where('user_id', $secondOwnerAdmin->id)->sole()->id;
    DB::table('users')->where('id', $secondOwnerAdmin->id)->update(['app_authentication_secret' => null, 'app_authentication_recovery_codes' => null]);
    foreach ([false, true] as $pending) {
        if ($pending) {
            $ownerCanonicalRecovery->atomic($ownerOperator, [$secondOwnerAdmin->id], function () use ($ownerCanonicalRecovery, $secondOwnerAdmin): array {
                $ownerCanonicalRecovery->saveState($ownerCanonicalRecovery->state($secondOwnerAdmin->id)->begin(), 0);

                return [];
            });
        }
        $denialBefore = ownerPersistenceSnapshot($ownerTarget);
        fails(fn () => $ownerCase->authorize(ownerPersistenceCommand($ownerTarget, 1)), AccessDenied::class);
        check(ownerPersistenceSnapshot($ownerTarget) == $denialBefore, 'Another administrator counts even with lost MFA/pending recovery');
    }
    DB::table('apollo_identity_memberships')->where('id', $secondOwnerMembership)->update(['active' => false]);

    $recoveryStage = 'owner audit failure rollback';
    ownerPersistenceReseedFactors($ownerTarget);
    DB::statement("ALTER TABLE apollo_identity_mfa_recovery_grants ADD CONSTRAINT apollo_owner_fixture_audit_failure CHECK (reason <> 'SYNTHETIC-OWNER-ROLLBACK')");
    try {
        $rollbackBefore = ownerPersistenceSnapshot($ownerTarget);
        fails(fn () => $ownerCase->authorize(ownerPersistenceCommand($ownerTarget, 1, ['reason' => 'SYNTHETIC-OWNER-ROLLBACK'])), QueryException::class);
        check(ownerPersistenceSnapshot($ownerTarget) == $rollbackBefore, 'Real failed audit rolls back factors/remember token, sessions, epoch and grant');
    } finally {
        DB::statement('ALTER TABLE apollo_identity_mfa_recovery_grants DROP CONSTRAINT apollo_owner_fixture_audit_failure');
    }
    ownerPersistenceReseedFactors($ownerTarget);
    DB::statement('ALTER TABLE apollo_identity_mfa_recovery_states ADD CONSTRAINT apollo_owner_fixture_state_failure CHECK (user_id <> '.$ownerTarget->id.' OR revision <> 2)');
    try {
        $rollbackBefore = ownerPersistenceSnapshot($ownerTarget);
        fails(fn () => $ownerCase->authorize(ownerPersistenceCommand($ownerTarget, 1)), QueryException::class);
        check(ownerPersistenceSnapshot($ownerTarget) == $rollbackBefore, 'Real failed state rolls back revocation');
    } finally {
        DB::statement('ALTER TABLE apollo_identity_mfa_recovery_states DROP CONSTRAINT apollo_owner_fixture_state_failure');
    }
    $ownerRenewal = $ownerCase->authorize(ownerPersistenceCommand($ownerTarget, 1));
    check($ownerRenewal['revision'] === 2 && $ownerRenewal['authorization_token'] !== $ownerReceipt['authorization_token'], 'Fresh grant and fencing revision after real rollback');
    $renewalBefore = ownerPersistenceSnapshot($ownerTarget);
    fails(fn () => $ownerCase->authorize(ownerPersistenceCommand($ownerTarget, 1)), MembershipConflict::class);
    check(ownerPersistenceSnapshot($ownerTarget) == $renewalBefore, 'Stale revision cannot revoke or create a grant');
    DB::table('apollo_identity_mfa_recovery_states')->where('user_id', $ownerTarget->id)->update(['revision' => 2147483646]);
    try {
        $ceilingBefore = ownerPersistenceSnapshot($ownerTarget);
        fails(fn () => $ownerCase->authorize(ownerPersistenceCommand($ownerTarget, 2147483646)), MembershipConflict::class);
        check(ownerPersistenceSnapshot($ownerTarget) == $ceilingBefore, 'Revision ceiling preserves space for enrollment completion');
    } finally {
        DB::table('apollo_identity_mfa_recovery_states')->where('user_id', $ownerTarget->id)->update(['revision' => 2]);
    }
    $ownerStore->atomic($ownerOperator, $ownerTarget->id, function () use ($ownerStore, $ownerTarget, $ownerReceipt, $ownerOperator): array {
        $oldGrant = $ownerStore->grant($ownerTarget->id, $ownerOperator, 1);
        check($oldGrant instanceof MfaRecoveryGrant, 'Original canonical grant remains auditable');
        fails(fn () => $oldGrant->requireUsable($ownerReceipt['authorization_token'], $ownerTarget->id, $ownerOperator, 2, new DateTimeImmutable), AccessDenied::class);
        fails(fn () => $oldGrant->requireUsable($ownerReceipt['authorization_token'], $ownerTarget->id, $ownerOperator, 1, $oldGrant->expiresAt), AccessDenied::class);

        return [];
    });

    $recoveryStage = 'owner actor schema invariants';
    foreach ([['actor_kind' => 'unknown'], ['actor_kind'                                               => 'http_administrator'], ['actor_user_id' => $ownerTarget->id],
        ['actor_membership_id'                           => $ownerMembershipId], ['owner_principal_id' => null], ['owner_principal_id' => 'unverified'],
        ['owner_reference'                               => null], ['owner_reference'                  => ''], ['owner_reference' => "forged\nreference"], ['owner_installation_id' => null]] as $change) {
        fails(fn () => DB::transaction(fn () => DB::table('apollo_identity_mfa_recovery_grants')->where('operation_id', $ownerCommand->operationId)->update($change)), QueryException::class);
    }
    $httpOwnerTarget = ownerPersistenceTarget('reservations');
    $httpOwnerApprover = ownerPersistenceTarget('reservations');
    $httpOwnerMembership = DB::table('apollo_identity_memberships')->where('operator_id', $ownerOperator)->where('user_id', $httpOwnerApprover->id)->sole()->id;
    $httpOwnerCommand = ownerPersistenceCommand($httpOwnerTarget);
    $ownerCanonicalRecovery->atomic($ownerOperator, [$httpOwnerTarget->id, $httpOwnerApprover->id], function () use ($ownerCanonicalRecovery,
        $ownerOperator, $httpOwnerTarget, $httpOwnerApprover, $httpOwnerMembership, $httpOwnerCommand): array {
        $state = $ownerCanonicalRecovery->state($httpOwnerTarget->id)->begin();
        $ownerCanonicalRecovery->saveState($state, 0);
        $ownerCanonicalRecovery->saveGrant(MfaRecoveryGrant::issue($httpOwnerTarget->id, $ownerOperator, 1,
            bin2hex(random_bytes(32)), new DateTimeImmutable), $httpOwnerCommand, $httpOwnerApprover->id, $httpOwnerMembership);

        return [];
    });
    $ownerStore->atomic($ownerOperator, $ownerTarget->id, function () use ($ownerStore, $ownerOperator, $httpOwnerCommand): array {
        fails(fn () => $ownerStore->previous($httpOwnerCommand->operationId, $ownerOperator), MembershipConflict::class);

        return [];
    });
    foreach ([['actor_user_id' => null], ['actor_membership_id'                                                           => null], ['owner_principal_id' => $ownerActor->principalId],
        ['owner_reference'                                      => $ownerActor->ownerReference], ['owner_installation_id' => $ownerActor->installationId]] as $change) {
        fails(fn () => DB::transaction(fn () => DB::table('apollo_identity_mfa_recovery_grants')->where('operation_id', $httpOwnerCommand->operationId)->update($change)), QueryException::class);
    }

    $recoveryStage = 'owner real concurrent authorization';
    require __DIR__.'/owner-mfa-recovery-lock.php';
    ownerMfaRecoveryLock($ownerTarget, $ownerCase, $ownerActor);

    $recoveryStage = 'owner history protected from destructive rollback';
    $historyBefore = DB::table('apollo_identity_mfa_recovery_grants')->orderBy('operation_id')->get()->all();
    fails(fn () => $ownerActorMigration->down(), RuntimeException::class);
    check(Schema::hasColumn('apollo_identity_mfa_recovery_grants', 'actor_kind') &&
        DB::table('apollo_identity_mfa_recovery_grants')->orderBy('operation_id')->get()->all() == $historyBefore, 'Migration rollback refuses to destroy owner constance');
} finally {
    // Exact generated users and membership IDs only; never erase other fixture/history rows.
    foreach ($ownerFixtureUserIds as $ownerUserId) {
        check(DB::table('users')->where('id', $ownerUserId)->where('name', 'Synthetic owner recovery user')->exists(), 'Cleanup must prove synthetic user ownership');
    }
    check(! DB::table('apollo_identity_mfa_recovery_grants')->whereIn('user_id', $ownerFixtureUserIds)->where('operator_id', '!=', $ownerOperator)->exists(), 'Cleanup refuses foreign owner grants');
    DB::table('apollo_identity_mfa_recovery_challenges')->whereIn('user_id', $ownerFixtureUserIds)->where('operator_id', $ownerOperator)->delete();
    DB::table('apollo_identity_mfa_recovery_grants')->whereIn('user_id', $ownerFixtureUserIds)->where('operator_id', $ownerOperator)->delete();
    DB::table('apollo_identity_mfa_recovery_states')->whereIn('user_id', $ownerFixtureUserIds)->delete();
    DB::table('apollo_identity_security_events')->whereIn('user_id', $ownerFixtureUserIds)->where('operator_id', $ownerOperator)->delete();
    DB::table('sessions')->whereIn('user_id', $ownerFixtureUserIds)->delete();
    DB::table('apollo_identity_memberships')->whereIn('id', $ownerFixtureMembershipIds)->whereIn('user_id', $ownerFixtureUserIds)->delete();
    DB::table('users')->whereIn('id', $ownerFixtureUserIds)->where('name', 'Synthetic owner recovery user')->delete();
}
check(DB::table('apollo_identity_mfa_recovery_grants')->orderBy('operation_id')->get()->all() == $legacyOwnerRows, 'Synthetic owner cleanup preserves every legacy HTTP grant');

echo "Apollo owner MFA recovery persistence verified\n";
