<?php

declare(strict_types=1);

use Apollo\Identity\Application\SecurityEventQueries;
use Apollo\Identity\Domain\AccessDenied;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

$eventQueries = app(SecurityEventQueries::class);
$eventUser = user();
check($eventUser->getAppAuthenticationSecret() !== null, 'Canonical credential positive control');
$eventIds = [];
$instant = '2026-10-06T10:00:00-04:00';
for ($index = 0; $index < 32; $index++) {
    $id = (string) Str::uuid();
    $eventIds[] = $id;
    DB::table('apollo_identity_security_events')->insert(['id' => $id, 'user_id' => $eventUser->id,
        'operator_id'                                          => 'operator-a', 'event' => $index % 2 === 0 ? 'mfa_enrolled' : 'password_reset', 'occurred_at' => $instant]);
}
$foreignEvent = (string) Str::uuid();
DB::table('apollo_identity_security_events')->insert(['id' => $foreignEvent, 'user_id' => $eventUser->id,
    'operator_id'                                          => 'operator-b', 'event' => 'password_reset', 'occurred_at' => $instant]);
// Historical security events do not disappear when the current identity loses access.
DB::table('users')->where('id', $eventUser->id)->update(['is_active' => false, 'deleted_at' => gmdate('c')]);
$journalBefore = hash('sha256', json_encode(DB::table('apollo_identity_security_events')->orderBy('id')->get(), JSON_THROW_ON_ERROR));
$eventIndexMigration = require $root.'/modules/Apollo/Identity/database/migrations/2026_10_07_000002_index_operator_security_history.php';
$index = DB::selectOne("SELECT indexdef FROM pg_indexes WHERE schemaname = current_schema() AND tablename = 'apollo_identity_security_events' AND indexname = 'apollo_security_operator_history'");
check($index !== null && str_contains($index->indexdef, '(operator_id, occurred_at, id)'), 'Security index supports operator-wide chronological ordering');
$eventIndexMigration->down();
check(DB::selectOne("SELECT indexdef FROM pg_indexes WHERE schemaname = current_schema() AND indexname = 'apollo_security_operator_history'") === null, 'Index rollback removes only the owned index');
check(hash('sha256', json_encode(DB::table('apollo_identity_security_events')->orderBy('id')->get(), JSON_THROW_ON_ERROR)) === $journalBefore, 'Index rollback preserves the journal');
$eventIndexMigration->up();
$eventOne = $eventQueries->read($admin->id, 'operator-a', $adminId, 1);
$eventTwo = $eventQueries->read($admin->id, 'operator-a', $adminId, 2);
check(count($eventOne['data']) === 25 && $eventOne['has_more'] && count($eventTwo['data']) === 7 && ! $eventTwo['has_more'], 'Bounded security event pages');
rsort($eventIds);
check(array_column([...$eventOne['data'], ...$eventTwo['data']], 'id') === $eventIds, 'Equal timestamps have stable UUID tie-breaking without foreign events');
check($eventQueries->read($admin->id, 'operator-a', $adminId, 1) === $eventOne, 'Unchanged journal produces stable pages');
check($eventQueries->read($admin->id, 'operator-a', $adminId, 1000) === ['data' => [], 'page' => 1000, 'has_more' => false], 'Empty security page exposes no global counts');
foreach ([...$eventOne['data'], ...$eventTwo['data']] as $event) {
    check(array_keys($event) === ['id', 'user_id', 'event', 'occurred_at'] && $event['user_id'] === $eventUser->id, 'Event projection does not serialize canonical credentials or contacts');
    check($event['occurred_at'] === '2026-10-06T14:00:00+00:00', 'Event instant is normalized to UTC');
}
foreach (['reservations', 'operations', 'sales', 'finance'] as $profile) {
    [$eventDeniedUser, $eventDeniedId] = $ids[$profile];
    fails(fn () => $eventQueries->read($eventDeniedUser->id, 'operator-a', $eventDeniedId, 1), AccessDenied::class);
    [$status] = identityResponse($kernel, '/security-events', $eventDeniedUser, $eventDeniedId);
    check($status === 403, 'Security journal denies non-administrator: '.$profile);
}
$eventBranch = membership($admin, 'administrator', ['branch_id' => 'branch-a']);
fails(fn () => $eventQueries->read($admin->id, 'operator-a', $eventBranch, 1), AccessDenied::class);
[$status, $eventDenied] = identityResponse($kernel, '/security-events', $admin, $eventBranch);
check($status === 403 && $eventDenied === ['error' => ['code' => 'access_denied', 'message' => 'Acceso no autorizado.']], 'Branch membership does not reveal account-wide history');
[$status, $eventResponse] = identityResponse($kernel, '/security-events?page=2', $admin, $adminId, ['HTTP_X_APOLLO_OPERATOR' => 'operator-b']);
check($status === 200 && $eventResponse === $eventTwo, 'Client operator header cannot change event query scope');
[$status] = identityResponse($kernel, '/security-events?operator_id=operator-b', $admin, $adminId);
check($status === 422, 'Operator query cannot choose another journal');
DB::table('apollo_identity_memberships')->where('id', $eventBranch)->update(['active' => false]);
[$status] = identityResponse($kernel, '/security-events', $admin, $eventBranch);
check($status === 403, 'Revoked audit membership is rejected immediately');
check(hash('sha256', json_encode(DB::table('apollo_identity_security_events')->orderBy('id')->get(), JSON_THROW_ON_ERROR)) === $journalBefore, 'Queries and denied requests cannot mutate the journal');

echo "Apollo security event queries PostgreSQL verified\n";
