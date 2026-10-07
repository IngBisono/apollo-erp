<?php

declare(strict_types=1);

use Apollo\Identity\Application\IdentityAccess;
use Apollo\Identity\Application\MembershipAdministrationStore;
use Apollo\Identity\Application\UserOnboarding;
use Apollo\Identity\Application\UserOnboardingStore;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\Authorization;
use Apollo\Identity\Domain\MembershipConflict;
use Apollo\Identity\Domain\UserInvitation;
use Apollo\Identity\Domain\WorkProfile;

$onboardingMembers = clone $store;
$onboardingMembers->records = [];
$onboardingMembers->changes = [];
$onboardingUsers = new class($onboardingMembers) implements UserOnboardingStore
{
    public array $commands = [];

    public array $created = [];

    public array $sent = [];

    public bool $enabled = false;

    public function __construct(public MembershipAdministrationStore $members) {}

    public function bootstrapAllowed(string $operatorId): bool
    {
        return $this->enabled && $operatorId === 'operator-a';
    }

    public function lockAndCheckInitialisation(): bool
    {
        return $this->members->records !== [];
    }

    public function previous(string $operationId, string $operatorId): ?array
    {
        return isset($this->commands[$operationId]) ? [...$this->commands[$operationId],
            'actor_user_id' => $this->members->changes[$operationId]['actor_user_id'],
            'result'        => $this->members->changes[$operationId]['result']] : null;
    }

    public function createUser(string $name, string $email): int
    {
        $this->created[] = [$name, $email];

        return 100 + count($this->created);
    }

    public function sendInitialLink(int $userId): void
    {
        $this->sent[] = $userId;
    }

    public function recordCommand(string $operationId, string $operatorId, string $kind, string $fingerprint): void
    {
        $this->commands[$operationId] = ['kind' => $kind, 'fingerprint' => $fingerprint];
    }
};
$directory->active = true;
$onboardingAdmin = member(WorkProfile::Administrator, ['startsAt' => new DateTimeImmutable('-1 hour')]);
$directory->memberships = [$onboardingAdmin];
$onboarding = new UserOnboarding(new IdentityAccess($directory, new Authorization), $onboardingMembers, $onboardingUsers);
$bootstrapId = 'cc111111-1111-1111-1111-111111111111';
$bootstrapInput = new UserInvitation($bootstrapId, 'Initial synthetic administrator', 'initial@example.invalid', WorkProfile::Administrator, 'Personal initial authorisation');
fails(fn () => $onboarding->bootstrap('operator-a', $bootstrapInput), AccessDenied::class);
$onboardingUsers->enabled = true;
fails(fn () => $onboarding->bootstrap('operator-b', $bootstrapInput), AccessDenied::class);
$initial = $onboarding->bootstrap('operator-a', $bootstrapInput);
check($initial['profile'] === 'administrator' && $initial['branch_id'] === null && count($onboardingUsers->created) === 1, 'Explicit initial administrator created once');
check($onboarding->bootstrap('operator-a', $bootstrapInput) === $initial && count($onboardingUsers->sent) === 1, 'Bootstrap replay cannot create another identity or deliver another link');
fails(fn () => $onboarding->bootstrap('operator-a', new UserInvitation('cc222222-2222-2222-2222-222222222222',
    'Second synthetic administrator', 'second@example.invalid', WorkProfile::Administrator, 'Second bootstrap')), AccessDenied::class);
$onboardingMembers->records[$bootstrapId] = member(WorkProfile::Administrator, ['id' => $bootstrapId, 'active' => false]);
fails(fn () => $onboarding->bootstrap('operator-a', new UserInvitation('cc333333-3333-3333-3333-333333333333',
    'Replacement administrator', 'replacement@example.invalid', WorkProfile::Administrator, 'Do not bypass recovery')), AccessDenied::class);
fails(fn () => $onboarding->bootstrap('operator-a', new UserInvitation($bootstrapId, 'Initial synthetic administrator',
    'initial@example.invalid', WorkProfile::Sales, 'Different bootstrap role')), InvalidArgumentException::class);

$invitation = new UserInvitation('dd111111-1111-1111-1111-111111111111', 'Invited synthetic colleague',
    'colleague@example.invalid', WorkProfile::Reservations, 'Approved new colleague');
$invited = $onboarding->invite(10, 'operator-a', $onboardingAdmin->id, $invitation);
check($invited['profile'] === 'reservations' && $invited['revision'] === 1, 'Explicit invited profile is preserved');
check($onboarding->invite(10, 'operator-a', $onboardingAdmin->id, $invitation) === $invited && count($onboardingUsers->sent) === 2, 'Invitation replay sends no second mail');
fails(fn () => $onboarding->invite(10, 'operator-a', $onboardingAdmin->id,
    new UserInvitation($invitation->operationId, $invitation->name, 'different@example.invalid', $invitation->profile, $invitation->reason)), MembershipConflict::class);
fails(fn () => $onboarding->invite(10, 'operator-a', $onboardingAdmin->id, $bootstrapInput), MembershipConflict::class);
$before = count($onboardingUsers->created);
foreach ([WorkProfile::Reservations, WorkProfile::Operations, WorkProfile::Sales, WorkProfile::Finance] as $profile) {
    $directory->memberships = [member($profile, ['startsAt' => new DateTimeImmutable('-1 hour')])];
    fails(fn () => $onboarding->invite(10, 'operator-a', $onboardingAdmin->id, $invitation), AccessDenied::class);
}
$directory->memberships = [member(WorkProfile::Administrator, ['startsAt' => new DateTimeImmutable('-1 hour'), 'branchId' => 'branch-a'])];
fails(fn () => $onboarding->invite(10, 'operator-a', $onboardingAdmin->id, $invitation), AccessDenied::class);
$directory->memberships = [member(WorkProfile::Administrator, ['startsAt' => new DateTimeImmutable('-1 hour'), 'endsAt' => new DateTimeImmutable('-1 minute')])];
fails(fn () => $onboarding->invite(10, 'operator-a', $onboardingAdmin->id, $invitation), AccessDenied::class);
check(count($onboardingUsers->created) === $before, 'Unauthorized authority never reaches account creation');
$directory->memberships = [member(WorkProfile::Administrator, ['startsAt' => new DateTimeImmutable('-1 hour'), 'endsAt' => new DateTimeImmutable('+1 hour')])];
fails(fn () => $onboarding->invite(10, 'operator-a', $onboardingAdmin->id,
    new UserInvitation('ee111111-1111-1111-1111-111111111111', 'Too long', 'long@example.invalid', WorkProfile::Sales,
        'Too long delegation', endsAt: new DateTimeImmutable('+2 hours'))), AccessDenied::class);
$directory->memberships = [$onboardingAdmin];
fails(fn () => $onboarding->invite(10, 'operator-b', $onboardingAdmin->id, $invitation), AccessDenied::class);
foreach (['', 'UPPER@EXAMPLE.INVALID', 'no-email', str_repeat('a', 255).'@example.invalid'] as $email) {
    fails(fn () => new UserInvitation($invitation->operationId, $invitation->name, $email, $invitation->profile, $invitation->reason), InvalidArgumentException::class);
}

echo "Apollo user onboarding unit verified\n";
