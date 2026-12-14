<?php

declare(strict_types=1);

use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\AdditionalPackage;
use Apollo\Identity\Domain\Capability;
use Apollo\Identity\Domain\MembershipChange;
use Apollo\Identity\Domain\ResourceScope;
use Apollo\Identity\Domain\UserInvitation;
use Apollo\Identity\Domain\WorkProfile;

$supportNow = new DateTimeImmutable('2026-10-05T12:00:00Z');
$supportMember = member(WorkProfile::TechnicalSupport, ['userId' => 11]);
check($supportMember->requiresMfa(), 'Temporary support always requires MFA');
check($supportMember->capabilities() === [Capability::TechnicalDiagnosticsView], 'No implicit business or administrative authority');
foreach ([['endsAt' => null], ['supportTicket'                                  => null], ['supportTicket' => ''],
    ['supportTicket'                           => "CASE-1\n"], ['supportTicket' => str_repeat('x', 121)],
    ['additionalPackage'                       => AdditionalPackage::ReservationPaymentsV1]] as $invalid) {
    fails(fn () => member(WorkProfile::TechnicalSupport, $invalid), InvalidArgumentException::class);
}
fails(fn () => member(WorkProfile::Sales, ['supportTicket' => 'CASE-1']), InvalidArgumentException::class);
check(! $supportMember->isCurrent(new DateTimeImmutable('2026-10-05T13:00:00Z')), 'Expiry excludes the exact final instant without maintenance');
check(! member(WorkProfile::TechnicalSupport, ['active' => false])->isCurrent($supportNow), 'Revocation denies an otherwise current support grant');
$supportChange = new MembershipChange($supportMember->id, $supportMember, 0, 'Approved personally for CASE-123');
$supportChange->requireAllowed(member(WorkProfile::Administrator), null, $supportNow);
fails(fn () => $supportChange->requireAllowed(member(WorkProfile::Reservations), null, $supportNow), AccessDenied::class);
fails(fn () => $supportChange->requireAllowed(member(WorkProfile::Administrator, ['userId' => 11]), null, $supportNow), AccessDenied::class);
fails(fn () => $supportChange->requireAllowed(member(WorkProfile::Administrator, ['endsAt' => $supportNow->modify('+10 minutes')]), null, $supportNow), AccessDenied::class);
$authorization->requireCapability($supportMember, Capability::TechnicalDiagnosticsView, new ResourceScope('operator-a'), $supportNow);
foreach ([Capability::MembersManage, Capability::AuditView, Capability::ManagerApprove, Capability::FinanceRefund] as $forbidden) {
    fails(fn () => $authorization->requireCapability($supportMember, $forbidden, new ResourceScope('operator-a'), $supportNow), AccessDenied::class);
}
$supportInvitation = new UserInvitation($supportMember->id, 'Synthetic support', 'support@example.invalid',
    WorkProfile::TechnicalSupport, 'Approved personal ticket', endsAt: $supportMember->endsAt, supportTicket: 'CASE-123');
check($supportInvitation->membership(11, 'operator-a', $supportNow)->supportTicket === 'CASE-123', 'Onboarding preserves the bounded support grant');
fails(fn () => $supportInvitation->requireBootstrap(), InvalidArgumentException::class);
fails(fn () => new UserInvitation($supportMember->id, 'Synthetic support', 'support@example.invalid',
    WorkProfile::TechnicalSupport, 'Missing bounds'), InvalidArgumentException::class);

// Commands issued before this additive field must still replay byte-for-byte.
$legacyMember = member(WorkProfile::Operations);
$legacySnapshot = ['id' => $legacyMember->id, 'user_id' => 10, 'operator_id' => 'operator-a',
    'profile'           => 'operations', 'package_version' => 1, 'additional_package' => null, 'branch_id' => null,
    'active'            => true, 'starts_at' => '2026-10-05T11:00:00+00:00', 'ends_at' => null, 'revision' => 1];
check($legacyMember->snapshot() === $legacySnapshot, 'Legacy membership representation stays identical');
check((new MembershipChange($legacyMember->id, $legacyMember, 0, 'Legacy command'))->fingerprint() ===
    hash('sha256', json_encode([$legacySnapshot, 0, 'Legacy command'], JSON_THROW_ON_ERROR)), 'Legacy membership command fingerprint stays identical');
$legacyInvitation = new UserInvitation($legacyMember->id, 'Synthetic colleague', 'colleague@example.invalid', WorkProfile::Sales, 'Legacy invitation');
check($legacyInvitation->fingerprint('operator-a', 'invitation') === hash('sha256', json_encode([
    'operator-a', 'invitation', $legacyMember->id, 'Synthetic colleague', 'colleague@example.invalid', 'sales', 'Legacy invitation', null, null, null,
], JSON_THROW_ON_ERROR)), 'Legacy invitation fingerprint stays identical');
check($supportMember->snapshot()['support_ticket'] === 'CASE-123', 'Support reference enters the audited snapshot');
$businessRevision = member(WorkProfile::Operations, ['id' => $supportMember->id, 'userId' => 11, 'revision' => 2]);
fails(fn () => (new MembershipChange($businessRevision->id, $businessRevision, 1, 'Convert support to business'))
    ->requireAllowed(member(WorkProfile::Administrator), $supportMember, $supportNow), AccessDenied::class);
echo "Apollo temporary support domain boundaries and legacy replay verified\n";
