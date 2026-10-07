<?php

declare(strict_types=1);

use Apollo\Identity\Application\UserOnboarding;
use Apollo\Identity\Console\BootstrapAdministratorCommand;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\UserInvitation;
use Apollo\Identity\Domain\WorkProfile;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Symfony\Component\Console\Tester\CommandTester;
use Webkul\Security\Models\User;

// The cached runner repeats against preserved canonical users but freshly
// recreated Apollo tables. Unique synthetic addresses avoid importing them.
Auth::forgetGuards();
$onboardingConfig = [];
foreach (['apollo.bootstrap_enabled', 'mail.default', 'mail.driver', 'mail.mailers.smtp.url', 'mail.mailers.smtp.host',
    'queue.default', 'queue.connections.database.driver', 'queue.connections.database.table',
    'queue.connections.database.connection', 'apollo.frontend_origin'] as $key) {
    $onboardingConfig[$key] = config($key);
}
config(['apollo.bootstrap_enabled'          => false, 'mail.default' => 'smtp', 'mail.driver' => null,
    'mail.mailers.smtp.url'                 => null, 'mail.mailers.smtp.host' => '127.0.0.1', 'queue.default' => 'database',
    'queue.connections.database.driver'     => 'database', 'queue.connections.database.table' => 'jobs',
    'queue.connections.database.connection' => null, 'apollo.frontend_origin' => 'http://127.0.0.1:4173']);
$bootstrapInput = new UserInvitation((string) Str::uuid(), 'Synthetic initial administrator',
    Str::uuid().'@example.invalid', WorkProfile::Administrator, 'Synthetic personal approval');
$onboarding = app(UserOnboarding::class);
fails(fn () => $onboarding->bootstrap('operator-a', $bootstrapInput), AccessDenied::class);
config(['apollo.bootstrap_enabled' => true]);
fails(fn () => $onboarding->bootstrap('operator-b', $bootstrapInput), AccessDenied::class);
$command = new BootstrapAdministratorCommand;
$command->setLaravel($app);
$tester = new CommandTester($command);
check($tester->execute(['--operator' => 'operator-a'], ['interactive' => false]) === 1, 'Non-interactive CLI cannot bootstrap');
$tester->setInputs([$bootstrapInput->name, $bootstrapInput->email, $bootstrapInput->reason, 'no']);
check($tester->execute(['--operator' => 'operator-a', '--operation' => $bootstrapInput->operationId], ['interactive' => true]) === 1,
    'Personal confirmation refusal cannot bootstrap');
check(! DB::table('users')->where('email', $bootstrapInput->email)->exists(), 'Refused CLI creates no user');
$tester->setInputs([$bootstrapInput->name, $bootstrapInput->email, $bootstrapInput->reason, 'yes']);
$bootstrapJobsBefore = DB::table('jobs')->count();
check($tester->execute(['--operator' => 'operator-a', '--operation' => $bootstrapInput->operationId], ['interactive' => true]) === 0,
    'Opt-in confirmed CLI creates first access');
$initial = $onboarding->bootstrap('operator-a', $bootstrapInput);
$initialUser = User::query()->findOrFail($initial['user_id']);
check($initialUser->partner_id !== null && DB::table('partners_partners')->where('id', $initialUser->partner_id)->where('user_id', $initialUser->id)->exists(),
    'Canonical observer creates the linked partner');
check($initialUser->roles()->count() === 0 && str_starts_with($initialUser->getAuthPassword(), '$2y$') &&
    $initialUser->getAppAuthenticationSecret() === null, 'No global role, shared password or pretend MFA');
$bootstrapAudit = DB::table('apollo_identity_membership_changes')->where('operation_id', $bootstrapInput->operationId)->first();
check($bootstrapAudit->actor_user_id === $initialUser->id && $bootstrapAudit->command_type === 'bootstrap', 'First grant has explicit self audit');
$initialJobs = DB::table('jobs')->count();
check($initialJobs === $bootstrapJobsBefore + 1 && $onboarding->bootstrap('operator-a', $bootstrapInput) == $initial && DB::table('jobs')->count() === $initialJobs,
    'Exact replay preserves one canonical user and one delivery job');
DB::table('apollo_identity_memberships')->where('id', $initial['id'])->update(['active' => false]);
fails(fn () => $onboarding->bootstrap('operator-a', new UserInvitation((string) Str::uuid(), 'Second bootstrap',
    Str::uuid().'@example.invalid', WorkProfile::Administrator, 'Do not bypass recovery')), AccessDenied::class);
config(['apollo.operator_id' => 'operator-b']);
fails(fn () => $onboarding->bootstrap('operator-b', new UserInvitation((string) Str::uuid(), 'Foreign bootstrap',
    Str::uuid().'@example.invalid', WorkProfile::Administrator, 'Do not bootstrap another operator')), AccessDenied::class);
config(['apollo.operator_id' => 'operator-a']);
require __DIR__.'/bootstrap-lock.php';
config($onboardingConfig);

echo "Apollo initial administrator PostgreSQL verified\n";
