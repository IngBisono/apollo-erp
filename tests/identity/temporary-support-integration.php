<?php

declare(strict_types=1);

use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

$supportUser = user();
membership($supportUser, 'sales', ['active' => false]);
$supportOperation = (string) Str::uuid();
$supportInput = ['operation_id' => $supportOperation, 'user_id' => $supportUser->id,
    'profile'                   => 'technical-support', 'package_version' => 1, 'active' => true,
    'starts_at'                 => gmdate('c', time() - 60), 'ends_at' => gmdate('c', time() + 3600),
    'expected_revision'         => 0, 'support_ticket' => 'CASE-2026-123', 'reason' => 'Approval verified personally for this diagnostic ticket'];
foreach (['support_ticket', 'ends_at'] as $required) {
    $missing = $supportInput;
    unset($missing[$required]);
    [$status] = identityResponse($kernel, '/support/memberships', $admin, $adminId, method: 'POST', body: $missing);
    check($status === 422, 'Support grant rejects missing '.$required);
}
[$status, $supportResult] = identityResponse($kernel, '/support/memberships', $admin, $adminId, method: 'POST', body: $supportInput);
check($status === 200 && $supportResult['data']['support_ticket'] === 'CASE-2026-123', 'Support HTTP grant persists ticket');
[$status] = identityResponse($kernel, '/memberships', $admin, $adminId, method: 'POST', body: $supportInput);
check($status === 422, 'Original membership route cannot silently accept a new support contract');
[$status, $legacySupportDirectory] = identityResponse($kernel, '/memberships', $admin, $adminId);
check($status === 200 && ! in_array($supportOperation, array_column($legacySupportDirectory['data'], 'id'), true), 'Original directory never returns the new support snapshot');
[$status] = identityResponse($kernel, '/memberships/'.$supportOperation.'/history', $admin, $adminId);
check($status === 403, 'Original history does not emit a support-only schema');
[$status, $technicalDirectory] = identityResponse($kernel, '/support/memberships', $admin, $adminId);
check($status === 200 && $technicalDirectory['data'][0]['support_ticket'] === 'CASE-2026-123', 'Administrator queries the explicit support directory');
[$status, $legacyAdministrator] = identityResponse($kernel, '/context', $admin, $adminId);
check($status === 200 && ! in_array('technical.diagnostics.view', $legacyAdministrator['data']['capabilities'], true), 'Original administrator projection retains the published capability boundary');
[$status, $supportReplay] = identityResponse($kernel, '/support/memberships', $admin, $adminId, method: 'POST', body: $supportInput);
check($status === 200 && $supportReplay == $supportResult, 'Identical support command replays its original result');
check(DB::table('apollo_identity_membership_changes')->where('membership_id', $supportOperation)->count() === 1, 'Support replay cannot duplicate audit');
[$status] = identityResponse($kernel, '/support/memberships', $admin, $adminId, method: 'POST', body: [...$supportInput, 'support_ticket' => 'CASE-OTHER']);
check($status === 409, 'Ticket is bound to the command fingerprint');
[$status, $supportContext] = identityResponse($kernel, '/support', $supportUser, $supportOperation);
check($status === 200 && $supportContext['data']['memberships'][0]['capabilities'] === ['technical.diagnostics.view'], 'Support receives only its technical capability');
[$status] = identityResponse($kernel, '', $supportUser, $supportOperation);
check($status === 403, 'Sole support context is obtained through the new contract');
foreach (['reservations', 'operations', 'sales', 'finance', 'administration'] as $area) {
    [$status] = identityResponse($kernel, '/areas/'.$area, $supportUser, $supportOperation);
    check($status === 403, 'Support cannot enter business area '.$area);
}
[$status] = identityResponse($kernel, '/support/memberships', $supportUser, $supportOperation, method: 'POST', body: $supportInput);
check($status === 403, 'Support cannot grant or elevate access');
[$status] = identityResponse($kernel, '/support/memberships', $supportUser, $supportOperation);
check($status === 403, 'Support cannot read the canonical directory');
[$status, $supportHistory] = identityResponse($kernel, '/support/memberships/'.$supportOperation.'/history', $admin, $adminId);
check($status === 200 && $supportHistory['data'][0]['after']['support_ticket'] === 'CASE-2026-123', 'Audited support history includes its reference');
DB::table('apollo_identity_memberships')->where('id', $supportOperation)->update(['ends_at' => gmdate('c', time() - 1)]);
[$status] = identityResponse($kernel, '/support', $supportUser, $supportOperation);
check($status === 401, 'Expired sole support access invalidates the session on the next request');
DB::table('apollo_identity_memberships')->where('id', $supportOperation)->update(['ends_at' => $supportInput['ends_at']]);
[$status] = identityResponse($kernel, '/support', $supportUser, $supportOperation);
check($status === 200, 'Expiry negative control has a live positive control');

DB::statement("ALTER TABLE apollo_identity_membership_changes ADD CONSTRAINT apollo_support_audit_test CHECK (reason <> 'Support audit failure')");
try {
    $failedSupportId = (string) Str::uuid();
    [$status] = identityResponse($kernel, '/support/memberships', $admin, $adminId, method: 'POST', body: [
        ...$supportInput, 'operation_id' => $failedSupportId, 'reason' => 'Support audit failure']);
    check($status === 500 && ! DB::table('apollo_identity_memberships')->where('id', $failedSupportId)->exists(), 'Audit failure leaves no support authority');
} finally {
    DB::statement('ALTER TABLE apollo_identity_membership_changes DROP CONSTRAINT apollo_support_audit_test');
}
[$status] = identityResponse($kernel, '/support/memberships/'.$supportOperation, $admin, $adminId, method: 'PATCH', body: [
    ...$supportInput, 'operation_id' => (string) Str::uuid(), 'expected_revision' => 1, 'active' => false, 'reason' => 'Ticket resolved']);
check($status === 200, 'Administrator revokes support with an audited revision');
[$status] = identityResponse($kernel, '/support', $supportUser, $supportOperation);
check($status === 401, 'Revoked sole support access invalidates the session');
check(DB::table('apollo_identity_memberships')->where('id', $supportOperation)->value('support_ticket') === 'CASE-2026-123', 'Revocation preserves ticket evidence');
config(['mail.default'                      => 'smtp', 'mail.driver' => null, 'mail.mailers.smtp.url' => null,
    'mail.mailers.smtp.host'                => '127.0.0.1', 'queue.default' => 'database',
    'queue.connections.database.driver'     => 'database', 'queue.connections.database.table' => 'jobs',
    'queue.connections.database.connection' => null, 'apollo.frontend_origin' => 'http://127.0.0.1:4173']);
$supportInvite = ['operation_id' => (string) Str::uuid(), 'name' => 'Synthetic support invitation',
    'email'                      => Str::uuid().'@example.invalid', 'profile' => 'technical-support', 'support_ticket' => 'CASE-INVITE',
    'ends_at'                    => gmdate('c', time() + 3600), 'reason' => 'Personal approval for new support identity'];
$supportJobs = DB::table('jobs')->count();
[$status, $invitedSupport] = identityResponse($kernel, '/support/users/invite', $admin, $adminId, method: 'POST', body: $supportInvite);
check($status === 200 && $invitedSupport['data']['support_ticket'] === 'CASE-INVITE', 'Canonical support invitation preserves its ticket');
[$status, $invitedSupportReplay] = identityResponse($kernel, '/support/users/invite', $admin, $adminId, method: 'POST', body: $supportInvite);
check($status === 200 && $invitedSupportReplay == $invitedSupport && DB::table('jobs')->count() === $supportJobs + 1, 'Support invitation retry queues one initial link only');
fails(fn () => DB::table('apollo_identity_memberships')->insert([
    'id'      => (string) Str::uuid(), 'user_id' => $supportUser->id, 'operator_id' => 'operator-a',
    'profile' => 'technical-support', 'package_version' => 1, 'active' => true, 'starts_at' => gmdate('c'),
]), QueryException::class);
echo "Apollo temporary support PostgreSQL and kernel HTTP boundaries verified\n";
