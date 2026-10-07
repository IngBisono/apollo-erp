<?php

declare(strict_types=1);

use Apollo\Identity\Application\MembershipAdministrationStore;
use Apollo\Identity\Application\UserOnboarding;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\MembershipConflict;
use Apollo\Identity\Domain\UserInvitation;
use Apollo\Identity\Domain\WorkProfile;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Webkul\Security\Models\User;

config(['mail.default'                      => 'smtp', 'mail.driver' => null, 'mail.mailers.smtp.url' => null,
    'mail.mailers.smtp.host'                => '127.0.0.1', 'queue.default' => 'database',
    'queue.connections.database.driver'     => 'database', 'queue.connections.database.table' => 'jobs',
    'queue.connections.database.connection' => null, 'apollo.frontend_origin' => 'http://127.0.0.1:4173']);
$onboarding = app(UserOnboarding::class);
$invite = new UserInvitation((string) Str::uuid(), 'Synthetic invited colleague', Str::uuid().'@example.invalid',
    WorkProfile::Finance, 'Approved synthetic finance colleague');
$jobsBefore = DB::table('jobs')->count();
$invited = $onboarding->invite($admin->id, 'operator-a', $adminId, $invite);
$canonical = User::query()->findOrFail($invited['user_id']);
check($canonical->email === $invite->email && $canonical->partner_id !== null && $canonical->roles()->count() === 0, 'One canonical user/partner without upstream roles');
check($invited['profile'] === 'finance' && $canonical->getAppAuthenticationSecret() === null, 'Explicit finance role still needs MFA');
check(DB::table('password_reset_tokens')->where('email', $invite->email)->exists() && DB::table('jobs')->count() === $jobsBefore + 1,
    'Committed access has its canonical expiring token and queued mail');
$payload = json_decode(DB::table('jobs')->orderByDesc('id')->value('payload'), true, flags: JSON_THROW_ON_ERROR);
$encrypted = $payload['data']['command'];
$decoded = Crypt::decryptString($encrypted);
check(str_contains($decoded, 'PasswordRecoveryMail') && ! str_contains($encrypted, 'PasswordRecoveryMail') &&
    ! str_contains($encrypted, $invite->email), 'Actual queued command is encrypted, not merely encoded');
check($onboarding->invite($admin->id, 'operator-a', $adminId, $invite) == $invited && DB::table('jobs')->count() === $jobsBefore + 1,
    'Replay creates no extra account/token/job');
fails(fn () => $onboarding->invite($admin->id, 'operator-a', $adminId, new UserInvitation($invite->operationId,
    $invite->name, Str::uuid().'@example.invalid', $invite->profile, $invite->reason)), MembershipConflict::class);
fails(fn () => app(MembershipAdministrationStore::class)->previous($invite->operationId, 'operator-a'), MembershipConflict::class);
$counts = fn (): array => array_map(fn (string $table): int => DB::table($table)->count(),
    ['users', 'partners_partners', 'apollo_identity_memberships', 'apollo_identity_membership_changes', 'password_reset_tokens', 'jobs']);
$originalCounts = $counts();
foreach ([$canonical, $foreign] as $duplicate) {
    fails(fn () => $onboarding->invite($admin->id, 'operator-a', $adminId, new UserInvitation((string) Str::uuid(),
        'Duplicate synthetic account', $duplicate->email, WorkProfile::Sales, 'No existing account import')), MembershipConflict::class);
}
DB::table('users')->where('id', $canonical->id)->update(['deleted_at' => gmdate('c')]);
fails(fn () => $onboarding->invite($admin->id, 'operator-a', $adminId, new UserInvitation((string) Str::uuid(),
    'Deleted synthetic account', $canonical->email, WorkProfile::Sales, 'No deleted account revival')), MembershipConflict::class);
DB::table('users')->where('id', $canonical->id)->update(['deleted_at' => null]);
check($counts() === $originalCounts, 'Duplicate/foreign/deleted refusals leave every store unchanged');
foreach ([$salesId, $otherOperatorId] as $untrusted) {
    fails(fn () => $onboarding->invite($admin->id, 'operator-a', $untrusted, $invite), AccessDenied::class);
}
// Trigger an actual database failure after the canonical observer has created
// the partner, to prove rollback rather than trusting a mocked transaction.
DB::statement("ALTER TABLE apollo_identity_membership_changes ADD CONSTRAINT onboarding_failure_control CHECK (reason <> 'Force onboarding failure')");
try {
    fails(fn () => $onboarding->invite($admin->id, 'operator-a', $adminId, new UserInvitation((string) Str::uuid(),
        'Atomic failure synthetic account', Str::uuid().'@example.invalid', WorkProfile::Sales, 'Force onboarding failure')), QueryException::class);
    check($counts() === $originalCounts, 'Audit failure rolls back user, partner, membership, token and job');
} finally {
    DB::statement('ALTER TABLE apollo_identity_membership_changes DROP CONSTRAINT onboarding_failure_control');
}
config(['mail.default' => 'log']);
fails(fn () => $onboarding->invite($admin->id, 'operator-a', $adminId, new UserInvitation((string) Str::uuid(),
    'Unsafe mail synthetic account', Str::uuid().'@example.invalid', WorkProfile::Sales, 'No insecure delivery')), RuntimeException::class);
check($counts() === $originalCounts, 'Unsafe transport cannot create an account');
config($onboardingConfig);

echo "Apollo user onboarding PostgreSQL verified\n";
