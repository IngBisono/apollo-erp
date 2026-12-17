<?php

declare(strict_types=1);

use Apollo\Identity\Application\MembershipAdministrationStore;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Domain\Membership;
use Apollo\Identity\Domain\WorkProfile;
use Apollo\Identity\Infrastructure\PasswordRecovery;
use Apollo\Identity\Infrastructure\PasswordRecoveryMail;
use Apollo\Parties\Application\PartnerDirectory;
use Apollo\Parties\Application\PartyCommand;
use Apollo\Parties\Application\PartyStore;
use Apollo\Parties\Domain\PartnerDetails;
use Apollo\Parties\Domain\PartyKind;
use Apollo\Parties\Domain\PartyProfile;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Str;
use PragmaRX\Google2FA\Google2FA;
use Webkul\Security\Models\User;

function requireFixture(bool $condition): void
{
    if (! $condition) {
        throw new RuntimeException;
    }
}

try {
    requireFixture(PHP_SAPI === 'cli' && in_array($argv[1] ?? '', ['seed', 'verify', 'code'], true));
    $descriptor = json_decode((string) getenv('APOLLO_RUNTIME_CONTEXT'), true, flags: JSON_THROW_ON_ERROR);
    requireFixture($descriptor['operator_id'] === 'operator-i21' && $descriptor['environment'] === 'preview' &&
        $descriptor['database_name'] === 'apollo_i21');
    $app = require dirname(__DIR__, 3).'/apps/apollo/bootstrap.php';
    $app->make(Kernel::class)->bootstrap();
    $secret = 'JBSWY3DPEHPK3PXP';
    if ($argv[1] === 'code') {
        $input = trim(stream_get_contents(STDIN));
        requireFixture((bool) preg_match('/\A[A-Z2-7]{16}\z/', $input));
        echo (new Google2FA)->getCurrentOtp($input)."\n";
        exit(0);
    }

    $admin = User::where('email', 'lifecycle-admin@example.invalid')->firstOrFail();
    $invitee = User::where('email', 'lifecycle-invitee@example.invalid')->firstOrFail();
    if ($argv[1] === 'seed') {
        $result = DB::transaction(function () use ($admin, $invitee, $secret): array {
            Auth::login($admin);
            $admin->forceFill(['app_authentication_secret' => $secret,
                'app_authentication_recovery_codes'        => ['synthetic-backup-code'], 'remember_token' => Str::random(60)])->save();
            $operator = (string) config('apollo.operator_id');
            $adminMembership = (string) Str::uuid();
            app(MembershipAdministrationStore::class)->save(new Membership($adminMembership, (int) $admin->id,
                $operator, WorkProfile::Administrator, 1, true, new DateTimeImmutable('-1 minute')));
            $details = new PartnerDetails('Synthetic backup agency', 'RESTORE-1515', null, null);
            $partner = app(PartnerDirectory::class)->create(PartyKind::Agency, null, $details, (int) $admin->id);
            $partyId = '15000000-0000-4000-a000-000000000001';
            $profile = new PartyProfile(PartyKind::Agency, $partyId, $partner->id, null, true, 1, 'optional', []);
            $store = app(PartyStore::class);
            $store->save($operator, $profile);
            $store->audit(new AuthorizedActor((int) $admin->id, $adminMembership, $operator, null),
                new PartyCommand(PartyKind::Agency, null, $partyId, $partyId, 0, true, 'optional', [], null, $details, null),
                null, $profile, ['name', 'tax_id']);
            $targets = [];
            foreach (['challenge', 'grant'] as $kind) {
                $email = 'restore-'.$kind.'@example.invalid';
                $user = User::create(['name' => 'Synthetic restore user', 'email' => $email, 'password' => 'synthetic-not-loginable']);
                $targets[$kind] = ['id' => $user->id, 'email' => $email];
                app(MembershipAdministrationStore::class)->save(new Membership((string) Str::uuid(), (int) $user->id,
                    $operator, WorkProfile::Reservations, 1, true, new DateTimeImmutable('-1 minute')));
            }
            app(MembershipAdministrationStore::class)->save(new Membership((string) Str::uuid(), (int) $invitee->id,
                $operator, WorkProfile::Reservations, 1, true, new DateTimeImmutable('-1 minute')));

            $token = Password::broker()->createToken($invitee);
            $recovery = app(PasswordRecovery::class);
            requireFixture($recovery->validToken($invitee, $token));
            for ($index = 0; $index < 3; $index++) {
                // Security notices would still send after token revocation.
                $admin->notify(new PasswordRecoveryMail(null, $recovery->origin()));
            }
            $queued = DB::table('jobs')->orderBy('id')->get();
            requireFixture($queued->count() === 3);
            DB::table('jobs')->where('id', $queued[1]->id)->update(['reserved_at' => time() - 3600, 'attempts' => 1]);
            DB::table('failed_jobs')->insert(['uuid' => (string) Str::uuid(), 'queue' => $queued[2]->queue,
                'connection'                         => 'database', 'payload' => $queued[2]->payload, 'exception' => 'Synthetic delivery failure']);
            DB::table('jobs')->where('id', $queued[2]->id)->delete();

            return ['adminMembership' => $adminMembership, 'targets' => $targets, 'token' => $token];
        });
        echo json_encode($result, JSON_THROW_ON_ERROR)."\n";
    } else {
        requireFixture($admin->app_authentication_secret === $secret && $admin->partner()->exists() &&
            $invitee->partner()->exists() && $admin->remember_token === null &&
            $admin->app_authentication_recovery_codes === null);
        $parties = app(PartyStore::class);
        $profile = $parties->find('operator-i21', PartyKind::Agency, null, '15000000-0000-4000-a000-000000000001');
        requireFixture($profile !== null && $profile->referencePolicy === 'optional' &&
            app(PartnerDirectory::class)->find($profile->partnerId)?->fields['tax_id'] === 'RESTORE1515' &&
            count($parties->history('operator-i21', $profile, 1)['data']) === 1);
        echo "Apollo canonical backup data verified\n";
    }
} catch (Throwable) {
    fwrite(STDERR, "Apollo canonical backup data unavailable.\n");
    exit(1);
}
