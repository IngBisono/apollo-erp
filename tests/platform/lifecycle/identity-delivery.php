<?php

declare(strict_types=1);

use Apollo\Identity\Application\MembershipAdministrationStore;
use Apollo\Identity\Application\UserOnboarding;
use Apollo\Identity\Domain\Membership;
use Apollo\Identity\Domain\UserInvitation;
use Apollo\Identity\Domain\WorkProfile;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Webkul\Security\Models\User;

$stage = 'bootstrap';
try {
    if (PHP_SAPI !== 'cli' || count($argv) !== 2 || ! in_array($argv[1], ['invite', 'drain', 'verify'], true) ||
        getenv('APOLLO_RUNTIME_CONTEXT') === false) {
        throw new RuntimeException;
    }
    $root = dirname(__DIR__, 3);
    $app = require $root.'/apps/apollo/bootstrap.php';
    $kernel = $app->make(Kernel::class);
    $kernel->bootstrap();
    if (config('apollo.local_delivery') === null || config('mail.from.address') !== 'apollo@example.invalid') {
        throw new RuntimeException;
    }
    $stage = $argv[1];
    if ($stage === 'invite') {
        $admin = User::where('email', 'lifecycle-admin@example.invalid')->firstOrFail();
        Auth::login($admin);
        $membership = new Membership((string) Str::uuid(), (int) $admin->id, config('apollo.operator_id'),
            WorkProfile::Administrator, 1, true, new DateTimeImmutable('-1 minute'));
        // Synthetic initial fixture grant, not a production bootstrap bypass.
        DB::transaction(fn () => app(MembershipAdministrationStore::class)->save($membership));
        $input = new UserInvitation((string) Str::uuid(), 'Synthetic lifecycle access', 'lifecycle-access@example.invalid',
            WorkProfile::Reservations, 'Synthetic personally approved invitation');
        $result = app(UserOnboarding::class)->invite((int) $admin->id, config('apollo.operator_id'), $membership->id, $input);
        $user = User::findOrFail($result['user_id']);
        $user->saveAppAuthenticationSecret('JBSWY3DPEHPK3PXP');
        foreach (['invite-partner' => (bool) $user->partner_id && $user->partner()->exists(),
            'invite-job'           => DB::table('jobs')->count() === 1,
            'invite-audit'         => DB::table('apollo_identity_membership_changes')->where('operation_id', $input->operationId)->count() === 1,
            'invite-replay'        => app(UserOnboarding::class)->invite((int) $admin->id, config('apollo.operator_id'), $membership->id, $input) == $result,
            'invite-job-replay'    => DB::table('jobs')->count() === 1] as $stage => $valid) {
            if (! $valid) {
                throw new RuntimeException;
            }
        }
    } elseif ($stage === 'drain') {
        if ($kernel->call('queue:work', ['connection' => 'database', '--once' => true, '--stop-when-empty' => true,
            '--sleep'                                 => 0, '--tries' => 1, '--timeout' => 10, '--force' => true]) !== 0 ||
            DB::table('jobs')->count() !== 0 || DB::table('failed_jobs')->count() !== 0) {
            throw new RuntimeException;
        }
    } else {
        $user = User::where('email', 'lifecycle-access@example.invalid')->firstOrFail();
        if (! $user->partner()->exists() || $user->partner->email !== $user->email ||
            $user->getAppAuthenticationSecret() !== 'JBSWY3DPEHPK3PXP' ||
            DB::table('password_reset_tokens')->where('email', $user->email)->exists() ||
            DB::table('apollo_identity_security_events')->where('user_id', $user->id)->where('event', 'password_reset')->count() !== 1 ||
            DB::table('apollo_identity_memberships')->where('user_id', $user->id)->count() !== 1) {
            throw new RuntimeException;
        }
    }
    echo "Dedicated identity delivery verified\n";
} catch (Throwable) {
    fwrite(STDERR, 'Dedicated identity delivery failed at '.$stage.".\n");
    exit(1);
}
