<?php

declare(strict_types=1);

use Apollo\Identity\Application\MfaRecoveryStore;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

// Included only after session-fixture's disposable database/account guards.
check(DB::getDatabaseName() === 'apollo_session_test' && str_starts_with((string) getenv('APOLLO_TEST_CONTAINER'), 'apollo-session-'), 'Disposable MFA fixture required');
if ($action === 'mfa-admin-state') {
    $state = app(MfaRecoveryStore::class)->state((int) $user->getKey());
    echo json_encode(['revision' => $state->revision, 'pending' => $state->pending,
        'secret'                 => filled($user->getAppAuthenticationSecret()), 'codes' => filled($user->getAppAuthenticationRecoveryCodes()),
        'password'               => hash('sha256', $user->getAuthPassword()),
        'memberships'            => hash('sha256', json_encode(DB::table('apollo_identity_memberships')->where('user_id', $user->getKey())->orderBy('id')->get(), JSON_THROW_ON_ERROR)),
        'sessions'               => DB::table('sessions')->where('user_id', $user->getKey())->count(),
        'grants'                 => DB::table('apollo_identity_mfa_recovery_grants')->where('user_id', $user->getKey())->count(),
    ], JSON_THROW_ON_ERROR);

    return;
}
$input = json_decode(stream_get_contents(STDIN), true, flags: JSON_THROW_ON_ERROR);
if ($action === 'mfa-admin-active') {
    check(is_bool($input['active'] ?? null), 'Known synthetic account state');
    DB::table('users')->where('id', $user->getKey())->update(['is_active' => $input['active']]);
} elseif ($action === 'mfa-admin-unshare') {
    DB::table('apollo_identity_memberships')->where('user_id', $user->getKey())->where('operator_id', 'operator-b')->delete();
} elseif ($action === 'mfa-admin-foreign') {
    check(is_bool($input['active'] ?? null), 'Known synthetic membership state');
    DB::table('apollo_identity_memberships')->where('user_id', $user->getKey())->where('operator_id', 'operator-b')->delete();
    DB::table('apollo_identity_memberships')->insert(['id' => (string) Str::uuid(), 'user_id' => $user->getKey(),
        'operator_id'                                      => 'operator-b', 'profile' => 'sales', 'package_version' => 1,
        'active'                                           => $input['active'], 'starts_at' => gmdate('c', time() - 3600)]);
} elseif ($action === 'mfa-admin-grant') {
    $row = DB::table('apollo_identity_mfa_recovery_grants')->where('user_id', $user->getKey())->sole();
    check($row->token_hash === hash('sha256', $input['token']) && ! str_contains(json_encode($row, JSON_THROW_ON_ERROR), $input['token']), 'Only digest, never token in grant/audit');
    check($row->actor_user_id === $input['actor'] && $row->actor_membership_id === $input['membership'] &&
        $row->operation_id === $input['operation_id'] && $row->reason === $input['reason'] && $row->evidence_reference === $input['evidence_reference'], 'Committed constance and actor');
    check((new DateTimeImmutable($row->expires_at))->getTimestamp() - (new DateTimeImmutable($row->issued_at))->getTimestamp() === 600, 'Persistent ten-minute TTL');
} elseif ($action === 'mfa-admin-reject-grant') {
    DB::statement("CREATE FUNCTION apollo_test_reject_grant() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RAISE EXCEPTION ''synthetic grant failure''; END;'");
    DB::statement('CREATE TRIGGER apollo_test_reject_grant BEFORE INSERT ON apollo_identity_mfa_recovery_grants FOR EACH ROW EXECUTE FUNCTION apollo_test_reject_grant()');
} elseif ($action === 'mfa-admin-restore-grant') {
    DB::statement('DROP TRIGGER apollo_test_reject_grant ON apollo_identity_mfa_recovery_grants');
    DB::statement('DROP FUNCTION apollo_test_reject_grant()');
} else {
    throw new RuntimeException('Unknown MFA fixture action');
}
echo 'Fixture action verified';
