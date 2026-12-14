<?php

declare(strict_types=1);

use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\MfaRecoveryAuthorization;
use Apollo\Identity\Domain\MfaRecoveryGrant;
use Apollo\Identity\Domain\MfaRecoveryState;
use Apollo\Identity\Domain\WorkProfile;

require_once __DIR__.'/support.php';

$instant = new DateTimeImmutable('2026-10-11T16:00:00Z');
$command = new MfaRecoveryAuthorization('d0dddddd-dddd-dddd-dddd-dddddddddddd', 11, 0,
    'Identidad verificada personalmente', 'CONSTANCIA-001');
check($command->fingerprint('operator-a') === $command->fingerprint('operator-a'), 'Stable command replay');
foreach ([
    new MfaRecoveryAuthorization($command->operationId, 12, 0, $command->reason, $command->evidenceReference),
    new MfaRecoveryAuthorization($command->operationId, 11, 1, $command->reason, $command->evidenceReference),
    new MfaRecoveryAuthorization($command->operationId, 11, 0, 'Otra constancia', $command->evidenceReference),
    new MfaRecoveryAuthorization($command->operationId, 11, 0, $command->reason, 'CONSTANCIA-002'),
] as $altered) {
    check($command->fingerprint('operator-a') !== $altered->fingerprint('operator-a'), 'Changed command cannot replay');
}
check($command->fingerprint('operator-a') !== $command->fingerprint('operator-b'), 'Operator-bound command');
foreach ([['operationId' => 'invalid'], ['targetUserId'                              => 0], ['expectedRevision' => -1],
    ['expectedRevision'                                 => 2147483647], ['reason'    => ''], ['reason' => " \n"], ['reason' => str_repeat('x', 2001)], ['reason' => "verified\0reference"],
    ['evidenceReference'                                => ''], ['evidenceReference' => str_repeat('x', 201)], ['evidenceReference' => "record\nforged"]] as $change) {
    fails(fn () => new MfaRecoveryAuthorization(...array_replace([
        'operationId' => $command->operationId, 'targetUserId' => 11, 'expectedRevision' => 0,
        'reason'      => $command->reason, 'evidenceReference' => $command->evidenceReference,
    ], $change)), InvalidArgumentException::class);
}
$admin = member(WorkProfile::Administrator, ['startsAt' => $instant->modify('-1 hour')]);
$command->requireAllowed($admin, 'operator-a', $instant);
foreach ([['userId' => 11], ['branchId'                                              => 'branch-a'], ['active' => false], ['operatorId' => 'operator-b'],
    ['startsAt'                         => $instant->modify('+1 second')], ['endsAt' => $instant]] as $change) {
    fails(fn () => $command->requireAllowed(member(WorkProfile::Administrator,
        ['startsAt' => $instant->modify('-1 hour'), ...$change]), 'operator-a', $instant), AccessDenied::class);
}
foreach ([WorkProfile::Finance, WorkProfile::Operations, WorkProfile::Reservations, WorkProfile::Sales] as $profile) {
    fails(fn () => $command->requireAllowed(member($profile, ['startsAt' => $instant->modify('-1 hour')]),
        'operator-a', $instant), AccessDenied::class);
}
$token = bin2hex(random_bytes(32));
$grant = MfaRecoveryGrant::issue(11, 'operator-a', 1, $token, $instant);
$grant->requireUsable($token, 11, 'operator-a', 1, $instant);
$grant->requireUsable($token, 11, 'operator-a', 1, $instant->modify('+599 seconds'));
check($grant->expiresAt == $instant->modify('+600 seconds'), 'Ten-minute TTL');
check(! str_contains(json_encode($grant, JSON_THROW_ON_ERROR), $token), 'Grant holds no plaintext token');
foreach ([['token' => bin2hex(random_bytes(32))], ['targetUserId'                  => 12], ['operatorId' => 'operator-b'],
    ['revision'                                                   => 2], ['now'    => $instant->modify('-1 second')], ['now' => $instant->modify('+600 seconds')],
    ['token'                                                      => ''], ['token' => str_repeat('A', 64)], ['token' => str_repeat('x', 64)]] as $change) {
    fails(fn () => $grant->requireUsable(...array_replace([
        'token' => $token, 'targetUserId' => 11, 'operatorId' => 'operator-a', 'revision' => 1, 'now' => $instant,
    ], $change)), AccessDenied::class);
}
$consumed = $grant->consume($token, 11, 'operator-a', 1, $instant->modify('+1 second'));
check($consumed->consumedAt == $instant->modify('+1 second'), 'Consumption creates immutable next state');
check($grant->consumedAt === null, 'Previous snapshot remains immutable');
fails(fn () => $consumed->requireUsable($token, 11, 'operator-a', 1, $instant->modify('+2 seconds')), AccessDenied::class);
fails(fn () => $consumed->consume($token, 11, 'operator-a', 1, $instant->modify('+2 seconds')), AccessDenied::class);
foreach ([['targetUserId' => 0], ['operatorId'                  => ''], ['revision' => 0], ['revision' => 2147483648],
    ['token'                                   => ''], ['token' => str_repeat('x', 64)]] as $change) {
    fails(fn () => MfaRecoveryGrant::issue(...array_replace([
        'targetUserId' => 11, 'operatorId' => 'operator-a', 'revision' => 1, 'token' => $token, 'now' => $instant,
    ], $change)), InvalidArgumentException::class);
}
$grant->requireUsable($token, 11, 'operator-a', 1, $instant->setTimezone(new DateTimeZone('America/Santo_Domingo')));
foreach (['2026-11-01T01:55:00-04:00', '2026-03-08T01:55:00-05:00'] as $transition) {
    $issued = (new DateTimeImmutable($transition))->setTimezone(new DateTimeZone('America/New_York'));
    $dstGrant = MfaRecoveryGrant::issue(11, 'operator-a', 1, $token, $issued);
    check($dstGrant->expiresAt->getTimestamp() - $issued->getTimestamp() === 600, 'TTL is elapsed seconds across DST');
    new MfaRecoveryGrant(11, 'operator-a', 1, $grant->tokenHash, $issued,
        $issued->setTimezone(new DateTimeZone('UTC'))->modify('+600 seconds'));
    fails(fn () => new MfaRecoveryGrant(11, 'operator-a', 1, $grant->tokenHash, $issued,
        $issued->setTimezone(new DateTimeZone('UTC'))->modify('+4200 seconds')), InvalidArgumentException::class);
    fails(fn () => $dstGrant->requireUsable($token, 11, 'operator-a', 1,
        $issued->setTimestamp($issued->getTimestamp() + 600)), AccessDenied::class);
}
$precise = new DateTimeImmutable('2026-10-11T16:00:00.123456Z');
$preciseGrant = MfaRecoveryGrant::issue(11, 'operator-a', 1, $token, $precise);
check($preciseGrant->expiresAt->format('u') === '123456', 'TTL retains instant precision');
fails(fn () => new MfaRecoveryGrant(11, 'operator-a', 1, $grant->tokenHash, $precise,
    new DateTimeImmutable('2026-10-11T16:10:00Z')), InvalidArgumentException::class);
foreach ([['tokenHash' => 'invalid'], ['expiresAt'                                                  => $instant->modify('+599 seconds')],
    ['consumedAt'                                  => $instant->modify('-1 second')], ['consumedAt' => $instant->modify('+600 seconds')]] as $change) {
    fails(fn () => new MfaRecoveryGrant(...array_replace([
        'targetUserId' => 11, 'operatorId' => 'operator-a', 'revision' => 1, 'tokenHash' => $grant->tokenHash,
        'issuedAt'     => $instant, 'expiresAt' => $instant->modify('+600 seconds'), 'consumedAt' => null,
    ], $change)), InvalidArgumentException::class);
}

$initial = new MfaRecoveryState(11);
$pending = $initial->begin();
$finished = $pending->finish();
check($initial->revision === 0 && ! $initial->pending && $pending->revision === 1 && $pending->pending &&
    $finished->revision === 2 && ! $finished->pending, 'Recovery transitions advance an immutable account epoch');
check($pending->begin()->revision === 2, 'New personal authorization fences a previous pending grant');
fails(fn () => $initial->finish(), AccessDenied::class);
foreach ([[0, 0, false], [11, -1, false], [11, 0, true], [11, 2147483648, false]] as $invalidState) {
    fails(fn () => new MfaRecoveryState(...$invalidState), InvalidArgumentException::class);
}
fails(fn () => (new MfaRecoveryState(11, 2147483647))->begin(), InvalidArgumentException::class);

echo "Apollo MFA recovery domain verified\n";
