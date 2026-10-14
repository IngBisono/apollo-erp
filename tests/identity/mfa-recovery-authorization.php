<?php

declare(strict_types=1);

use Apollo\Identity\Application\MfaRecoveryAdministration;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\MembershipConflict;
use Apollo\Identity\Domain\MfaRecoveryAuthorization;
use Apollo\Identity\Infrastructure\SessionAuthentication;
use Illuminate\Database\QueryException;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Webkul\Security\Models\User;

function personalAuthorizationCase(User $actor, bool $verified = true): array
{
    Auth::forgetGuards();
    Auth::guard('web')->setUser($actor);
    $request = Request::create('/');
    $session = app('session')->driver();
    $session->setId(Str::random(40));
    $session->start();
    $request->setLaravelSession($session);
    $request->setUserResolver(fn (?string $guard = null) => Auth::guard($guard)->user());
    app()->instance('request', $request);
    // Simulate an already completed MFA proof. This case test does not replace
    // the separate real HTTP/TOTP checks of the forthcoming approval endpoint.
    $authentication = app(SessionAuthentication::class);
    $authentication->stamp($request, $verified, $authentication->fingerprint($actor));
    $session->save();

    return [app(MfaRecoveryAdministration::class), $request];
}
function personalTarget(): array
{
    $target = user();
    $password = bin2hex(random_bytes(24));
    $target->forceFill(['password'          => Hash::make($password),
        'app_authentication_recovery_codes' => [hash('sha256', 'synthetic-old-code')],
        'remember_token'                    => Str::random(60)])->saveQuietly();
    membership($target, 'reservations');
    DB::table('sessions')->insert(['id' => Str::random(40), 'user_id' => $target->id,
        'payload'                       => base64_encode(serialize([])), 'last_activity' => time()]);

    return [$target, $password];
}
function personalSnapshot(User $target): array
{
    return ['user'    => $target->fresh()->getRawOriginal(),
        'state'       => DB::table('apollo_identity_mfa_recovery_states')->where('user_id', $target->id)->get()->toArray(),
        'grants'      => DB::table('apollo_identity_mfa_recovery_grants')->where('user_id', $target->id)->get()->toArray(),
        'sessions'    => DB::table('sessions')->where('user_id', $target->id)->get()->toArray(),
        'memberships' => DB::table('apollo_identity_memberships')->where('user_id', $target->id)->orderBy('id')->get()->toArray()];
}
function personalCommand(User $target, int $revision = 0): MfaRecoveryAuthorization
{
    return new MfaRecoveryAuthorization((string) Str::uuid(), $target->id, $revision,
        'Synthetic personally verified identity', 'SYNTHETIC-ONLY');
}

$recoveryStage = 'personal authorization positive control';
[$personal, $personalPassword] = personalTarget();
$personalBefore = personalSnapshot($personal);
[$personalCase, $personalRequest] = personalAuthorizationCase($admin);
$personalCommand = personalCommand($personal);
$personalResult = $personalCase->authorize($admin->id, 'operator-a', $adminId, $personalCommand);
check($personalResult['user_id'] === $personal->id && $personalResult['revision'] === 1 && ! $personalResult['replayed'], 'Authorization returns target and committed revision');
check(preg_match('/^[a-f0-9]{64}$/D', $personalResult['authorization_token']) === 1, 'One-time grant is an unpredictable 32-byte value');
$personalAfter = personalSnapshot($personal);
check($personalAfter['user']['app_authentication_secret'] === null && $personalAfter['user']['app_authentication_recovery_codes'] === null, 'Both canonical factors are revoked');
check($personalAfter['sessions'] === [] && $personalBefore['sessions'] !== [], 'Owned canonical sessions are deleted');
check($personalBefore['user']['remember_token'] !== $personalAfter['user']['remember_token'], 'Remember credentials are rotated');
check($personalAfter['memberships'] == $personalBefore['memberships'], 'Authorization never changes permissions or scopes');
$unchanged = array_diff_key($personalBefore['user'], array_flip(['updated_at', 'app_authentication_secret', 'app_authentication_recovery_codes', 'remember_token']));
check(array_intersect_key($personalAfter['user'], $unchanged) === $unchanged, 'Other canonical account data stays unchanged');
check($recoveryStore->state($personal->id)->pending && $recoveryStore->state($personal->id)->revision === 1, 'Pending recovery fences password-only access');
check(! str_contains(json_encode($personalAfter['grants'], JSON_THROW_ON_ERROR), $personalResult['authorization_token']), 'Audit retains no plaintext grant');
$personalGrant = $personalAfter['grants'][0];
check($personalGrant->actor_user_id === $admin->id && $personalGrant->actor_membership_id === $adminId &&
    $personalGrant->reason === $personalCommand->reason && $personalGrant->evidence_reference === $personalCommand->evidenceReference, 'Personal constance and actor are persisted atomically');
check(new DateTimeImmutable($personalResult['expires_at']) == new DateTimeImmutable($personalGrant->expires_at), 'Response expiry is the committed immutable expiry');
$replay = $personalCase->authorize($admin->id, 'operator-a', $adminId, $personalCommand);
check($replay['authorization_token'] === null && $replay['replayed'] && $replay['expires_at'] === $personalResult['expires_at'], 'Replay returns immutable metadata without regenerating or disclosing the token');
check(personalSnapshot($personal) == $personalAfter, 'Replay cannot repeat revocation, history or epoch');
fails(fn () => $personalCase->authorize($admin->id, 'operator-a', $adminId,
    new MfaRecoveryAuthorization($personalCommand->operationId, $personal->id, 0, 'Different intent', 'SYNTHETIC-ONLY')), MembershipConflict::class);

$recoveryStage = 'personal authorization rejected sessions and roles';
foreach (['reservations', 'operations', 'sales', 'finance'] as $profile) {
    [$actor, $actorMembership] = $ids[$profile];
    [$case] = personalAuthorizationCase($actor);
    [$target] = personalTarget();
    $before = personalSnapshot($target);
    fails(fn () => $case->authorize($actor->id, 'operator-a', $actorMembership, personalCommand($target)), AccessDenied::class);
    check(personalSnapshot($target) == $before, 'Non-administrator rejection leaves all target data intact');
}
foreach (['unverified', 'expired', 'changed-password', 'wrong-user', 'branch', 'self', 'wrong-operator'] as $denial) {
    [$target] = personalTarget();
    [$case, $request] = personalAuthorizationCase($admin, $denial !== 'unverified');
    $actorId = $admin->id;
    $actorMembership = $adminId;
    $operator = 'operator-a';
    $oldPassword = $admin->getRawOriginal('password');
    if ($denial === 'expired') {
        $request->session()->put('apollo.authentication.issued_at', time() - 9 * 3600);
    }
    if ($denial === 'changed-password') {
        DB::table('users')->where('id', $admin->id)->update(['password' => Hash::make(Str::random(40))]);
    }
    if ($denial === 'wrong-user') {
        $actorId = $sales->id;
    }
    if ($denial === 'branch') {
        $actorMembership = $branchMembership;
    }
    if ($denial === 'self') {
        $target = $admin;
    }
    if ($denial === 'wrong-operator') {
        $operator = 'operator-b';
    }
    $before = personalSnapshot($target);
    try {
        fails(fn () => $case->authorize($actorId, $operator, $actorMembership, personalCommand($target)), AccessDenied::class);
        check(personalSnapshot($target) == $before, 'Rejected approver evidence leaves target unchanged');
    } finally {
        if ($denial === 'changed-password') {
            DB::table('users')->where('id', $admin->id)->update(['password' => $oldPassword]);
        }
    }
}

$recoveryStage = 'personal authorization exclusive identity and revision';
foreach ([true, false] as $active) {
    [$target] = personalTarget();
    membership($target, 'operations', ['operator_id' => 'operator-b', 'active' => $active]);
    [$case] = personalAuthorizationCase($admin);
    $before = personalSnapshot($target);
    fails(fn () => $case->authorize($admin->id, 'operator-a', $adminId, personalCommand($target)), AccessDenied::class);
    check(personalSnapshot($target) == $before, 'Foreign active or inactive ownership denies authorization without collateral revocation');
}
[$target] = personalTarget();
[$case] = personalAuthorizationCase($admin);
$before = personalSnapshot($target);
fails(fn () => $case->authorize($admin->id, 'operator-a', $adminId, personalCommand($target, 1)), MembershipConflict::class);
check(personalSnapshot($target) == $before, 'Stale revision cannot revoke factors or sessions');

[$target] = personalTarget();
DB::table('apollo_identity_mfa_recovery_states')->insert(['user_id' => $target->id, 'revision' => 2147483646, 'pending' => true]);
$before = personalSnapshot($target);
fails(fn () => $case->authorize($admin->id, 'operator-a', $adminId, personalCommand($target, 2147483646)), MembershipConflict::class);
check(personalSnapshot($target) == $before, 'Authorization cannot exhaust the epoch required to finish enrollment');

$recoveryStage = 'personal authorization replay actor and supersession';
$otherApprover = user();
$otherApproverMembership = membership($otherApprover, 'administrator');
[$case] = personalAuthorizationCase($otherApprover);
fails(fn () => $case->authorize($otherApprover->id, 'operator-a', $otherApproverMembership, $personalCommand), MembershipConflict::class);
check(personalSnapshot($personal) == $personalAfter, 'A different approver cannot replay or redisclose an existing authorization');
[$case] = personalAuthorizationCase($admin);
$newAuthorization = personalCommand($personal, 1);
$superseding = $case->authorize($admin->id, 'operator-a', $adminId, $newAuthorization);
check($superseding['revision'] === 2 && $superseding['authorization_token'] !== $personalResult['authorization_token'], 'New personal authorization supersedes the old epoch and token');
check($recoveryStore->state($personal->id)->pending && $recoveryStore->state($personal->id)->revision === 2, 'Supersession never lifts pending recovery');
$recoveryStore->atomic('operator-a', [$personal->id], function () use ($recoveryStore, $personal, $personalResult): array {
    $old = $recoveryStore->grant($personal->id, 'operator-a', 1);
    fails(fn () => $old->requireUsable($personalResult['authorization_token'], $personal->id, 'operator-a', 2, new DateTimeImmutable), AccessDenied::class);

    return [];
});
check($case->authorize($admin->id, 'operator-a', $adminId, $personalCommand)['authorization_token'] === null, 'Old intent replay never reveals its superseded token');

$recoveryStage = 'personal authorization reconciliation after target changes';
foreach (['disabled', 'shared-active', 'shared-inactive'] as $change) {
    $foreignId = null;
    if ($change === 'disabled') {
        DB::table('users')->where('id', $personal->id)->update(['is_active' => false]);
    } else {
        $foreignId = membership($personal, 'operations', ['operator_id' => 'operator-b', 'active' => $change === 'shared-active']);
    }
    $before = personalSnapshot($personal);
    try {
        $historical = $case->authorize($admin->id, 'operator-a', $adminId, $personalCommand);
        check($historical === [...$personalResult, 'authorization_token' => null, 'replayed' => true], 'Same-actor receipt is reconcilable without a new token');
        fails(fn () => $case->authorize($admin->id, 'operator-a', $adminId,
            personalCommand($personal, $recoveryStore->state($personal->id)->revision)), AccessDenied::class);
        check(personalSnapshot($personal) == $before, 'Historical reconciliation cannot modify an ineligible account');
    } finally {
        if ($foreignId !== null) {
            DB::table('apollo_identity_memberships')->where('id', $foreignId)->delete();
        } else {
            DB::table('users')->where('id', $personal->id)->update(['is_active' => true]);
        }
    }
}

$recoveryStage = 'personal authorization rollback after credential revocation';
[$target] = personalTarget();
[$case] = personalAuthorizationCase($admin);
$before = personalSnapshot($target);
DB::statement("ALTER TABLE apollo_identity_mfa_recovery_grants ADD CONSTRAINT apollo_test_authorization_rollback CHECK (reason <> 'SYNTHETIC-ROLLBACK')");
try {
    fails(fn () => $case->authorize($admin->id, 'operator-a', $adminId,
        new MfaRecoveryAuthorization((string) Str::uuid(), $target->id, 0, 'SYNTHETIC-ROLLBACK', 'SYNTHETIC-ONLY')), QueryException::class);
    check(personalSnapshot($target) == $before, 'Audit failure rolls back factors, remember credentials, sessions, epoch and grant');
} finally {
    DB::statement('ALTER TABLE apollo_identity_mfa_recovery_grants DROP CONSTRAINT apollo_test_authorization_rollback');
}
$recoveryStage = 'personal authorization runtime configuration';
config(['session.driver' => 'array']);
try {
    fails(fn () => $case->authorize($admin->id, 'operator-a', $adminId, personalCommand($target)), RuntimeException::class);
    check(personalSnapshot($target) == $before, 'Unsupported session store fails without destructive writes');
} finally {
    config(['session.driver' => 'database']);
}

$recoveryStage = 'personal authorization password-only login blocked';
Auth::forgetGuards();
$authentication = app(SessionAuthentication::class);
$login = $authentication->login(['email' => $personal->email, 'password' => $personalPassword]);
check($login['status'] !== 'authenticated', 'Actual password validation cannot bypass pending recovery despite low-privilege role');
echo "Apollo personal MFA authorization case verified\n";
