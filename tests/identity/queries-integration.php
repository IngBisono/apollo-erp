<?php

declare(strict_types=1);

use Apollo\Identity\Application\MembershipQueries;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\Membership;
use Apollo\Identity\Domain\MembershipChange;
use Apollo\Identity\Domain\WorkProfile;
use Apollo\Identity\Infrastructure\PostgresMembershipQueryStore;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

$queries = app(MembershipQueries::class);
fails(fn () => (new PostgresMembershipQueryStore(DB::connection('sqlite')))->directory('operator-a', null, 1), RuntimeException::class);
$queryUser = user();
$queryBranch = membership($admin, 'administrator', ['branch_id' => 'query-branch']);
$expectedIds = [$queryBranch];
for ($index = 0; $index < 32; $index++) {
    $expectedIds[] = membership($queryUser, 'operations', ['branch_id' => 'query-branch', 'active' => $index !== 0]);
}
$queryDisabled = user();
DB::table('users')->where('id', $queryDisabled->id)->update(['is_active' => false]);
$expectedIds[] = membership($queryDisabled, 'sales', ['branch_id' => 'query-branch']);
$queryDeleted = user();
$deletedId = membership($queryDeleted, 'sales', ['branch_id' => 'query-branch']);
DB::table('users')->where('id', $queryDeleted->id)->update(['deleted_at' => gmdate('c')]);
$queryForeign = membership($queryUser, 'operations', ['branch_id' => 'query-branch', 'operator_id' => 'operator-b']);
$queryOtherBranch = membership($queryUser, 'operations', ['branch_id' => 'query-other']);
$one = $queries->directory($admin->id, 'operator-a', $queryBranch, 1);
$two = $queries->directory($admin->id, 'operator-a', $queryBranch, 2);
$three = $queries->directory($admin->id, 'operator-a', $queryBranch, 3);
check(count($one['data']) === 25 && $one['has_more'] && count($two['data']) === 9 && ! $two['has_more'], 'Bounded directory pages');
check($three['data'] === [] && ! $three['has_more'], 'Out-of-range page is empty without global counts');
$actualIds = array_column([...$one['data'], ...$two['data']], 'id');
sort($expectedIds);
check($actualIds === $expectedIds, 'Pages cover scoped records once in stable ID order');
check($queries->directory($admin->id, 'operator-a', $queryBranch, 1) === $one, 'Unchanged directory has stable pagination');
foreach ([...$one['data'], ...$two['data']] as $row) {
    check($row['operator_id'] === 'operator-a' && $row['branch_id'] === 'query-branch', 'No foreign directory scope');
    check(array_keys($row['user']) === ['name', 'email', 'active'] && str_ends_with($row['user']['email'], '@example.invalid'), 'Canonical user allowlist');
}
$directoryJson = json_encode([$one, $two], JSON_THROW_ON_ERROR);
check(DB::table('users')->where('id', $queryUser->id)->value('app_authentication_secret') !== null, 'Secret exclusion has a populated canonical positive control');
check(! str_contains($directoryJson, 'password') && ! str_contains($directoryJson, 'app_authentication') && ! str_contains($directoryJson, 'remember_token'), 'Directory never contains credential fields');

$historyTarget = membership($queryUser, 'operations');
for ($revision = 2; $revision <= 30; $revision++) {
    $next = new Membership($historyTarget, $queryUser->id, 'operator-a', WorkProfile::Operations, 1, $revision !== 30,
        new DateTimeImmutable('-1 hour'), branchId: 'query-branch', revision: $revision);
    $administration->apply($admin->id, 'operator-a', $adminId,
        new MembershipChange((string) Str::uuid(), $next, $revision - 1, 'Synthetic history '.$revision));
}
$history = $queries->history($admin->id, 'operator-a', $queryBranch, $historyTarget, 1);
$historyTwo = $queries->history($admin->id, 'operator-a', $queryBranch, $historyTarget, 2);
$fullHistory = $queries->history($admin->id, 'operator-a', $adminId, $historyTarget, 2);
check(count($history['data']) === 25 && $history['has_more'] && count($historyTwo['data']) === 3 && ! $historyTwo['has_more'], 'History pagination includes revoked targets');
check(count($fullHistory['data']) === 4, 'Full administrator can read original wider-scope event');
check($history['data'][0]['after']['revision'] === 30 && $history['data'][0]['before']['revision'] === 29, 'Latest revision comes first even for equal timestamps');
$seen = [];
foreach ([...$history['data'], ...$historyTwo['data']] as $event) {
    check($event['before']['branch_id'] === 'query-branch' && $event['after']['branch_id'] === 'query-branch', 'Both historical scopes must be visible');
    check(! isset($seen[$event['operation_id']]), 'No duplicate history rows');
    $seen[$event['operation_id']] = true;
    check(! array_key_exists('fingerprint', $event) && $event['actor_user_id'] === $admin->id, 'History excludes command fingerprints');
}
foreach ([$queryForeign, $queryOtherBranch, (string) Str::uuid()] as $hidden) {
    fails(fn () => $queries->history($admin->id, 'operator-a', $queryBranch, $hidden, 1), AccessDenied::class);
    [$status, $denied] = identityResponse($kernel, '/memberships/'.$hidden.'/history', $admin, $queryBranch);
    check($status === 403 && $denied === ['error' => ['code' => 'access_denied', 'message' => 'Acceso no autorizado.']], 'Unknown/foreign IDs are indistinguishable');
}
$queryCreation = new Membership((string) Str::uuid(), $queryUser->id, 'operator-a', WorkProfile::Operations, 1, true,
    new DateTimeImmutable('-1 minute'), branchId: 'query-branch');
$administration->apply($admin->id, 'operator-a', $adminId,
    new MembershipChange($queryCreation->id, $queryCreation, 0, 'Branch-local creation'));
$creationHistory = $queries->history($admin->id, 'operator-a', $queryBranch, $queryCreation->id, 1);
check(count($creationHistory['data']) === 1 && $creationHistory['data'][0]['before'] === null, 'Branch-local creation is visible without a prior snapshot');
$snapshotControl = [...$queryCreation->snapshot(), 'future_private' => 'synthetic-private-control'];
DB::table('apollo_identity_membership_changes')->where('operation_id', $queryCreation->id)
    ->update(['after' => json_encode($snapshotControl, JSON_THROW_ON_ERROR)]);
check(str_contains(DB::table('apollo_identity_membership_changes')->where('operation_id', $queryCreation->id)->value('after'), 'synthetic-private-control'), 'Snapshot private-field positive control is present');
check(! str_contains(json_encode($queries->history($admin->id, 'operator-a', $queryBranch, $queryCreation->id, 1), JSON_THROW_ON_ERROR), 'synthetic-private-control'), 'Snapshot allowlist excludes uncontracted fields');
DB::table('apollo_identity_membership_changes')->where('operation_id', $queryCreation->id)
    ->update(['occurred_at' => '2026-10-07T08:10:15-04:00']);
$databaseTimezone = DB::selectOne("SELECT current_setting('TimeZone') AS timezone")->timezone;
$journalBeforeProjection = DB::table('apollo_identity_membership_changes')->where('operation_id', $queryCreation->id)->first();
try {
    foreach (['UTC', 'America/Santo_Domingo'] as $timezone) {
        DB::select("SELECT set_config('TimeZone', ?, false)", [$timezone]);
        $rawInstant = DB::table('apollo_identity_membership_changes')->where('operation_id', $queryCreation->id)->value('occurred_at');
        check((new DateTimeImmutable($rawInstant))->getOffset() === ($timezone === 'UTC' ? 0 : -14400), 'Database timezone control is really active');
        $projected = $queries->history($admin->id, 'operator-a', $queryBranch, $queryCreation->id, 1);
        check($projected['data'][0]['occurred_at'] === '2026-10-07T12:10:15+00:00', 'History exposes the same UTC instant regardless of PostgreSQL timezone');
        [$status, $httpHistory] = identityResponse($kernel, '/memberships/'.$queryCreation->id.'/history', $admin, $queryBranch);
        check($status === 200 && $httpHistory === $projected, 'HTTP history preserves the normalized projection');
    }
} finally {
    DB::select("SELECT set_config('TimeZone', ?, false)", [$databaseTimezone]);
}
check(DB::table('apollo_identity_membership_changes')->where('operation_id', $queryCreation->id)->first() == $journalBeforeProjection, 'UTC projection does not modify the stored journal');
echo "Apollo membership history UTC projection verified\n";
[$status, $page] = identityResponse($kernel, '/memberships?page=2', $admin, $queryBranch);
check($status === 200 && $page['page'] === 2 && ! $page['has_more'], 'HTTP uses scoped query pagination');
[$status] = identityResponse($kernel, '/memberships', $sales, $salesId);
check($status === 403, 'Sales cannot enumerate identities');
foreach (['reservations', 'operations', 'sales', 'finance'] as $profile) {
    [$queryDeniedUser, $queryDeniedId] = $ids[$profile];
    foreach (['/memberships', '/memberships/'.$historyTarget.'/history'] as $path) {
        [$status] = identityResponse($kernel, $path, $queryDeniedUser, $queryDeniedId);
        check($status === 403, 'Only administrators read directory and history: '.$profile);
    }
}
DB::table('apollo_identity_memberships')->where('id', $queryBranch)->update(['active' => false]);
[$status] = identityResponse($kernel, '/memberships', $admin, $queryBranch);
check($status === 403, 'Revoked read context is rejected immediately');

echo "Apollo membership queries PostgreSQL verified\n";
