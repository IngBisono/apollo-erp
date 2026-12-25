<?php

declare(strict_types=1);

use Apollo\Identity\Application\IdentityAccess;
use Apollo\Identity\Application\IdentityDirectory;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\Authorization;
use Apollo\Identity\Domain\Capability;
use Apollo\Identity\Domain\Membership;
use Apollo\Identity\Domain\ResourceScope;
use Apollo\Identity\Domain\WorkProfile;

require __DIR__.'/support.php';

$now = new DateTimeImmutable('2026-10-05T12:00:00Z');
function member(WorkProfile $profile, array $overrides = []): Membership
{
    return new Membership(...array_replace([
        'id'       => 'a0aaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'userId' => 10, 'operatorId' => 'operator-a',
        'profile'  => $profile, 'packageVersion' => 1, 'active' => true,
        'startsAt' => new DateTimeImmutable('2026-10-05T11:00:00Z'),
        'endsAt'   => $profile === WorkProfile::TechnicalSupport ? new DateTimeImmutable('2026-10-05T13:00:00Z') : null,
        'branchId' => null, 'supportTicket' => $profile === WorkProfile::TechnicalSupport ? 'CASE-123' : null,
    ], $overrides));
}

// Expected matrix is independent of the implementation; every enum addition must be reviewed here.
$matrix = [
    'administrator' => ['reservations.view', 'reservations.write', 'reservations.cancel', 'reservations.suspend',
        'reservations.collect_payment', 'reservations.voucher_settings', 'operations.view', 'operations.dispatch', 'operations.transition',
        'operations.costs', 'sales.view', 'sales.write', 'sales.quote', 'sales.handoff', 'finance.view',
        'finance.invoice', 'finance.receivable', 'finance.payable', 'finance.treasury', 'finance.refund',
        'administration.view', 'identity.members.manage', 'configuration.manage', 'audit.view', 'approvals.manager', 'technical.diagnostics.view'],
    'reservations'      => ['reservations.view', 'reservations.write', 'reservations.cancel', 'reservations.suspend'],
    'operations'        => ['operations.view', 'operations.dispatch', 'operations.transition', 'operations.costs'],
    'sales'             => ['sales.view', 'sales.write', 'sales.quote', 'sales.handoff'],
    'finance'           => ['finance.view', 'finance.invoice', 'finance.receivable', 'finance.payable', 'finance.treasury', 'finance.refund'],
    'technical-support' => ['technical.diagnostics.view'],
];
$authorization = new Authorization;
$tested = 0;
foreach (WorkProfile::cases() as $profile) {
    check($profile->requiresMfa() === in_array($profile->value, ['administrator', 'finance', 'technical-support'], true), 'Privileged MFA policy');
    $membership = member($profile);
    foreach (Capability::cases() as $capability) {
        $operation = fn () => $authorization->requireCapability($membership, $capability,
            new ResourceScope('operator-a', null, 10), $now);
        if (in_array($capability->value, $matrix[$profile->value], true)) {
            $operation();
        } else {
            fails($operation, AccessDenied::class);
        }
        $tested++;
    }
    foreach ([['active' => false], ['packageVersion'                                          => 2], ['operatorId' => 'operator-b'],
        ['startsAt'                                  => $now->modify('+1 second')], ['endsAt' => $now]] as $overrides) {
        fails(fn () => $authorization->requireCurrent(member($profile, $overrides), 'operator-a', $now), AccessDenied::class);
    }
    // Start is inclusive; expiration is exclusive, independent of the PHP runtime timezone.
    $authorization->requireCurrent(member($profile, ['startsAt' => $now]), 'operator-a', $now);
    $authorization->requireCurrent(member($profile, ['endsAt' => $now->modify('+1 second')]), 'operator-a', $now);
}
check($tested === count(WorkProfile::cases()) * count(Capability::cases()), 'Matrix must cover every pair');
check(WorkProfile::tryFrom('audit') === null && WorkProfile::tryFrom('support') === null, 'No separate audit or permanent support profile');

$scoped = member(WorkProfile::Administrator, ['branchId' => 'branch-a']);
check(array_values(array_filter(Capability::cases(), static fn (Capability $capability): bool => ! in_array($capability, $scoped->capabilities(), true)))
    === [Capability::ReservationsVoucherSettings], 'A branch administrator lacks only what belongs to the whole operator');
fails(fn () => $authorization->requireAnyCapability($scoped, [Capability::ReservationsVoucherSettings], 'operator-a', $now), AccessDenied::class);
$authorization->requireCapability($scoped, Capability::FinanceView, new ResourceScope('operator-a', 'branch-a'), $now);
foreach ([new ResourceScope('operator-a'), new ResourceScope('operator-a', 'branch-b'),
    new ResourceScope('operator-b', 'branch-a')] as $scope) {
    fails(fn () => $authorization->requireCapability($scoped, Capability::FinanceView, $scope, $now), AccessDenied::class);
}
foreach ([null, 11] as $owner) {
    foreach ([Capability::SalesView, Capability::SalesQuote] as $capability) {
        fails(fn () => $authorization->requireCapability(member(WorkProfile::Sales), $capability,
            new ResourceScope('operator-a', null, $owner), $now), AccessDenied::class);
    }
}
fails(fn () => member(WorkProfile::Administrator, ['endsAt' => new DateTimeImmutable('2026-10-05T10:00:00Z')]), InvalidArgumentException::class);

$directory = new class implements IdentityDirectory
{
    public bool $active = true;

    public array $memberships = [];

    public function isActive(int $userId): bool
    {
        return $this->active;
    }

    public function memberships(int $userId, string $operatorId): array
    {
        return array_values(array_filter($this->memberships, fn (Membership $m): bool => $m->userId === $userId && $m->operatorId === $operatorId));
    }

    public function membership(int $userId, string $operatorId, string $membershipId): ?Membership
    {
        foreach ($this->memberships($userId, $operatorId) as $membership) {
            if ($membership->id === $membershipId) {
                return $membership;
            }
        }

        return null;
    }
};
$administrator = member(WorkProfile::Administrator);
$directory->memberships = [$administrator, member(WorkProfile::Finance, ['id' => 'inactive', 'active' => false]),
    member(WorkProfile::Operations, ['id' => 'other-operator', 'operatorId' => 'operator-b']),
    member(WorkProfile::Sales, ['id' => 'other-user', 'userId' => 11])];
$access = new IdentityAccess($directory, $authorization);
check(count($access->memberships(10, 'operator-a', $now)) === 1, 'Only current own operator membership returned');
check($access->select(10, 'operator-a', $administrator->id, $now) === $administrator, 'Canonical membership selected');
foreach ([[11, 'operator-a', $administrator->id], [10, 'operator-b', $administrator->id], [10, 'operator-a', 'missing']] as $request) {
    fails(fn () => $access->select(...[...$request, $now]), AccessDenied::class);
}
fails(fn () => $access->authorize(10, 'operator-a', $administrator->id, Capability::MembersManage,
    new ResourceScope('operator-b'), $now), AccessDenied::class);
$directory->active = false;
fails(fn () => $access->select(10, 'operator-a', $administrator->id, $now), AccessDenied::class);
fails(fn () => $access->memberships(10, 'operator-a', $now), AccessDenied::class);

echo "Apollo identity matrix verified: {$tested} profile/capability pairs plus contextual boundaries\n";
require __DIR__.'/administration-unit.php';
require __DIR__.'/temporary-support-unit.php';
require __DIR__.'/queries-unit.php';
require __DIR__.'/onboarding-unit.php';
require __DIR__.'/security-events-unit.php';
require __DIR__.'/mfa-recovery-unit.php';
require __DIR__.'/mfa-recovery-challenge-unit.php';
require __DIR__.'/owner-mfa-recovery-domain.php';
require __DIR__.'/owner-mfa-recovery-authority.php';
