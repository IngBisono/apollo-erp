<?php

declare(strict_types=1);

use Apollo\Identity\Application\MembershipAdministration;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\AdditionalPackage;
use Apollo\Identity\Domain\Membership;
use Apollo\Identity\Domain\MembershipChange;
use Apollo\Identity\Domain\MembershipConflict;
use Apollo\Identity\Domain\WorkProfile;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

$administration = app(MembershipAdministration::class);
$target = user();
$targetOriginal = membership($target, 'reservations');
$grantId = (string) Str::uuid();
$begin = new DateTimeImmutable('-1 minute');
$finish = new DateTimeImmutable('+2 hours');
$desired = new Membership($grantId, $target->id, 'operator-a', WorkProfile::Reservations, 1, true, $begin,
    $finish, additionalPackage: AdditionalPackage::ReservationPaymentsV1);
$grant = new MembershipChange($grantId, $desired, 0, 'Temporary collection coverage');
// Force a non-UTC PostgreSQL session: each stored instant must retain its true offset.
DB::statement("SET TIME ZONE 'America/Santo_Domingo'");
$result = $administration->apply($admin->id, 'operator-a', $adminId, $grant);
check($result['revision'] === 1 && $result['additional_package'] === 'reservation-payments:v1', 'Grant records versioned payment package');
check($administration->apply($admin->id, 'operator-a', $adminId, $grant) == $result, 'Identical replay returns original result');
check(DB::table('apollo_identity_membership_changes')->where('membership_id', $grantId)->count() === 1, 'Replay creates one audit event only');
$audit = DB::table('apollo_identity_membership_changes')->where('operation_id', $grantId)->first();
check($audit->before === null && json_decode($audit->after, true)['revision'] === 1 && $audit->actor_membership_id === $adminId, 'Audit carries actor, previous and new values');
check(abs((new DateTimeImmutable($audit->occurred_at))->getTimestamp() - time()) < 10, 'Audit instant not shifted by business timezone');
fails(fn () => $administration->apply($admin->id, 'operator-a', $adminId,
    new MembershipChange($grantId, $desired, 0, 'Altered replay')), MembershipConflict::class);
fails(fn () => $administration->apply($sales->id, 'operator-a', $salesId, $grant), AccessDenied::class);
$own = new Membership((string) Str::uuid(), $admin->id, 'operator-a', WorkProfile::Administrator, 1, true, $begin);
fails(fn () => $administration->apply($admin->id, 'operator-a', $adminId,
    new MembershipChange($own->id, $own, 0, 'Self elevation')), AccessDenied::class);
$foreign = user();
membership($foreign, 'reservations', ['operator_id' => 'operator-b']);
$foreignDesired = new Membership((string) Str::uuid(), $foreign->id, 'operator-a', WorkProfile::Administrator, 1, true, $begin);
fails(fn () => $administration->apply($admin->id, 'operator-a', $adminId,
    new MembershipChange($foreignDesired->id, $foreignDesired, 0, 'Import foreign identity')), AccessDenied::class);
$revision2 = new Membership($grantId, $target->id, 'operator-a', WorkProfile::Operations, 1, true, $begin, $finish, revision: 2);
$revise = new MembershipChange((string) Str::uuid(), $revision2, 1, 'Replace assignment without silent privilege accumulation');
$administration->apply($admin->id, 'operator-a', $adminId, $revise);
check($administration->apply($admin->id, 'operator-a', $adminId, $grant)['revision'] === 1, 'Old operation replay never restores an old revision');
check(DB::table('apollo_identity_memberships')->where('id', $grantId)->value('revision') === 2, 'Replay leaves latest state untouched');
$stale = new MembershipChange((string) Str::uuid(), $revision2, 1, 'Stale revision');
fails(fn () => $administration->apply($admin->id, 'operator-a', $adminId, $stale), MembershipConflict::class);
$revoked = new Membership($grantId, $target->id, 'operator-a', WorkProfile::Operations, 1, false, $begin, $finish, revision: 3);
$revoke = new MembershipChange((string) Str::uuid(), $revoked, 2, 'Coverage no longer needed');
$administration->apply($admin->id, 'operator-a', $adminId, $revoke);
check(DB::table('apollo_identity_memberships')->where('id', $grantId)->value('active') === false, 'Revoke is logical, never deletion');
fails(fn () => DB::table('apollo_identity_memberships')->where('id', $grantId)->delete(), QueryException::class);
$auditRows = DB::table('apollo_identity_membership_changes')->where('membership_id', $grantId)->get();
check(count($auditRows) === 3 && json_decode($auditRows[0]->after, true)['revision'] === 1, 'Previous snapshots never change');

$sameBranch = new Membership((string) Str::uuid(), $target->id, 'operator-a', WorkProfile::Operations, 1, true, $begin, branchId: 'branch-a');
$administration->apply($admin->id, 'operator-a', $branchMembership, new MembershipChange($sameBranch->id, $sameBranch, 0, 'Branch coverage'));
$moveForeignBranch = new Membership($grantId, $target->id, 'operator-a', WorkProfile::Operations, 1, true, $begin, branchId: 'branch-a', revision: 4);
fails(fn () => $administration->apply($admin->id, 'operator-a', $branchMembership,
    new MembershipChange((string) Str::uuid(), $moveForeignBranch, 3, 'Move wider scope into own branch')), AccessDenied::class);

// A real constraint failure after save must roll the membership back with its audit.
DB::statement("ALTER TABLE apollo_identity_membership_changes ADD CONSTRAINT apollo_admin_audit_failure CHECK (reason <> 'Force atomic failure')");
$failure = new Membership((string) Str::uuid(), $target->id, 'operator-a', WorkProfile::Operations, 1, true, $begin);
fails(fn () => $administration->apply($admin->id, 'operator-a', $adminId,
    new MembershipChange($failure->id, $failure, 0, 'Force atomic failure')), QueryException::class);
check(! DB::table('apollo_identity_memberships')->where('id', $failure->id)->exists(), 'Audit failure rolls back the granted authority');
DB::statement('ALTER TABLE apollo_identity_membership_changes DROP CONSTRAINT apollo_admin_audit_failure');
require __DIR__.'/administration-lock.php';
[$status] = identityResponse($kernel, '/memberships', $sales, $salesId, method: 'POST', body: [
    'operation_id' => (string) Str::uuid(), 'user_id' => $target->id, 'profile' => 'sales', 'package_version' => 1,
    'active'       => true, 'starts_at' => $begin->format('c'), 'expected_revision' => 0, 'reason' => 'No privilege']);
check($status === 403, 'HTTP controller invokes business authorization');
DB::statement("SET TIME ZONE 'UTC'");

echo "Apollo membership administration PostgreSQL verified\n";
