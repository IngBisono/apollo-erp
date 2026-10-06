<?php

declare(strict_types=1);

use Apollo\Identity\Application\IdentityAccess;
use Apollo\Identity\Application\MembershipAdministration;
use Apollo\Identity\Application\MembershipAdministrationStore;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\AdditionalPackage;
use Apollo\Identity\Domain\Authorization;
use Apollo\Identity\Domain\Capability;
use Apollo\Identity\Domain\Membership;
use Apollo\Identity\Domain\MembershipChange;
use Apollo\Identity\Domain\MembershipConflict;
use Apollo\Identity\Domain\WorkProfile;

$targetId = 'b0bbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
check(array_map(fn (AdditionalPackage $package): string => $package->value, AdditionalPackage::cases()) === ['reservation-payments:v1'], 'New package versions require explicit matrix review');
$extra = member(WorkProfile::Reservations, ['id' => $targetId, 'userId' => 11,
    'additionalPackage'                          => AdditionalPackage::ReservationPaymentsV1]);
check($extra->requiresMfa(), 'Payment capability requires MFA even outside the Finance profile');
check(in_array(Capability::ReservationsCollectPayment, $extra->capabilities(), true), 'Explicit package grants only collection');
check(! in_array(Capability::FinanceRefund, $extra->capabilities(), true), 'Payment package cannot refund');
fails(fn () => member(WorkProfile::Sales, ['additionalPackage' => AdditionalPackage::ReservationPaymentsV1]), InvalidArgumentException::class);
fails(fn () => member(WorkProfile::Reservations, ['packageVersion' => 2, 'additionalPackage' => AdditionalPackage::ReservationPaymentsV1]), InvalidArgumentException::class);
$change = new MembershipChange($targetId, $extra, 0, 'Enable controlled collection');
$change->requireAllowed(member(WorkProfile::Administrator), null, $now);
fails(fn () => $change->requireAllowed(member(WorkProfile::Administrator, ['userId' => 11]), null, $now), AccessDenied::class);
fails(fn () => $change->requireAllowed(member(WorkProfile::Administrator), $extra, $now), MembershipConflict::class);
fails(fn () => $change->requireAllowed(member(WorkProfile::Administrator, ['endsAt' => $now->modify('+1 hour')]), null, $now), AccessDenied::class);
foreach (['', ' ', str_repeat('x', 2001)] as $reason) {
    fails(fn () => new MembershipChange($targetId, $extra, 0, $reason), InvalidArgumentException::class);
}
fails(fn () => new MembershipChange($targetId, $extra, 1, 'Mismatch'), InvalidArgumentException::class);
$coverage = member(WorkProfile::Operations, ['id' => $targetId, 'userId' => 11, 'endsAt' => $now->modify('+1 hour')]);
(new MembershipChange($targetId, $coverage, 0, 'Temporary coverage'))
    ->requireAllowed(member(WorkProfile::Administrator, ['endsAt' => $now->modify('+1 hour')]), null, $now);
fails(fn () => (new MembershipChange($targetId, $coverage, 0, 'Unsupported delegator'))
    ->requireAllowed(member(WorkProfile::Reservations), null, $now), AccessDenied::class);
check($coverage->isCurrent($now) && ! $coverage->isCurrent($now->modify('+1 hour')), 'Coverage expires without a scheduler');

$directory->active = true;
$admin = member(WorkProfile::Administrator, ['startsAt' => new DateTimeImmutable('-1 hour')]);
$directory->memberships = [$admin];
$store = new class implements MembershipAdministrationStore
{
    public array $records = [];

    public array $changes = [];

    public function atomic(string $operatorId, array $userIds, callable $operation): array
    {
        return $operation();
    }

    public function linkedUser(int $userId, string $operatorId): bool
    {
        return $userId === 11 && $operatorId === 'operator-a';
    }

    public function find(string $membershipId, string $operatorId): ?Membership
    {
        return $this->records[$membershipId] ?? null;
    }

    public function previous(string $operationId, string $operatorId): ?array
    {
        return $this->changes[$operationId] ?? null;
    }

    public function save(Membership $membership): void
    {
        $this->records[$membership->id] = $membership;
    }

    public function audit(int $actorUserId, string $actorMembershipId, MembershipChange $change, ?Membership $before, DateTimeImmutable $now): void
    {
        $this->changes[$change->operationId] = ['actor_user_id' => $actorUserId, 'fingerprint' => $change->fingerprint(), 'result' => $change->desired->snapshot()];
    }
};
$administration = new MembershipAdministration(new IdentityAccess($directory, new Authorization), $store);
check($administration->apply(10, 'operator-a', $admin->id, $change) === $extra->snapshot(), 'Allowed change persisted');
check($administration->apply(10, 'operator-a', $admin->id, $change) === $extra->snapshot() && count($store->changes) === 1, 'Replay does not append another event');
fails(fn () => $administration->apply(10, 'operator-a', $admin->id, new MembershipChange($targetId, $extra, 0, 'Changed reason')), MembershipConflict::class);
fails(fn () => $administration->apply(10, 'operator-b', $admin->id, $change), AccessDenied::class);
$directory->memberships = [member(WorkProfile::Administrator, ['startsAt' => new DateTimeImmutable('-1 hour'), 'branchId' => 'branch-a'])];
fails(fn () => $administration->apply(10, 'operator-a', $admin->id, $change), AccessDenied::class);
$directory->memberships = [member(WorkProfile::Sales, ['startsAt' => new DateTimeImmutable('-1 hour')])];
fails(fn () => $administration->apply(10, 'operator-a', $admin->id, $change), AccessDenied::class);
$directory->memberships = [$admin];
$directory->active = false;
fails(fn () => $administration->apply(10, 'operator-a', $admin->id, $change), AccessDenied::class);

echo "Apollo membership administration unit verified\n";
