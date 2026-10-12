<?php

declare(strict_types=1);

use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\MfaRecoveryChallenge;

$challengeNow = new DateTimeImmutable('2026-10-12T00:00:00.123456-04:00');
$challengeSession = hash('sha256', 'synthetic-session');
$challengeFingerprint = hash('sha256', 'synthetic-captured-credentials');
$challenge = new MfaRecoveryChallenge('11111111-1111-4111-8111-111111111111', 10, 'operator-a', 1,
    $challengeSession, $challengeFingerprint, 'synthetic-opaque-ciphertext', $challengeNow, $challengeNow->modify('+300 seconds'));
$challenge->requireUsable(10, 'operator-a', 1, $challengeSession, $challengeFingerprint, $challengeNow);
foreach ([
    [11, 'operator-a', 1, $challengeSession, $challengeFingerprint, $challengeNow],
    [10, 'operator-b', 1, $challengeSession, $challengeFingerprint, $challengeNow],
    [10, 'operator-a', 2, $challengeSession, $challengeFingerprint, $challengeNow],
    [10, 'operator-a', 1, hash('sha256', 'another-session'), $challengeFingerprint, $challengeNow],
    [10, 'operator-a', 1, $challengeSession, hash('sha256', 'changed-credentials'), $challengeNow],
    [10, 'operator-a', 1, $challengeSession, $challengeFingerprint, $challengeNow->modify('-1 microsecond')],
    [10, 'operator-a', 1, $challengeSession, $challengeFingerprint, $challengeNow->modify('+300 seconds')],
] as $input) {
    fails(fn () => $challenge->requireUsable(...$input), AccessDenied::class);
}
$completedChallenge = $challenge->complete(10, 'operator-a', 1, $challengeSession, $challengeFingerprint, $challengeNow->modify('+1 second'));
check($challenge->completedAt === null && $completedChallenge->completedAt !== null, 'Completion is immutable');
fails(fn () => $completedChallenge->requireUsable(10, 'operator-a', 1, $challengeSession, $challengeFingerprint, $challengeNow->modify('+2 seconds')), AccessDenied::class);
fails(fn () => new MfaRecoveryChallenge('invalid', 10, 'operator-a', 1, $challengeSession, $challengeFingerprint,
    'synthetic-ciphertext', $challengeNow, $challengeNow->modify('+300 seconds')), InvalidArgumentException::class);
fails(fn () => new MfaRecoveryChallenge($challenge->id, 10, 'operator-a', 1, $challengeSession, $challengeFingerprint,
    'synthetic-ciphertext', $challengeNow, $challengeNow->modify('+301 seconds')), InvalidArgumentException::class);
echo "Apollo recovery challenge domain verified\n";

$exhausted = new MfaRecoveryChallenge($challenge->id, 10, 'operator-a', 1, $challengeSession, $challengeFingerprint,
    'synthetic-ciphertext', $challengeNow, $challengeNow->modify('+300 seconds'), attempts: 5);
fails(fn () => $exhausted->requireUsable(10, 'operator-a', 1, $challengeSession, $challengeFingerprint, $challengeNow), AccessDenied::class);
foreach ([-1, 6] as $invalidBudget) {
    fails(fn () => new MfaRecoveryChallenge($challenge->id, 10, 'operator-a', 1, $challengeSession, $challengeFingerprint,
        'synthetic-ciphertext', $challengeNow, $challengeNow->modify('+300 seconds'), attempts: $invalidBudget), InvalidArgumentException::class);
}
echo "Apollo recovery confirmation domain verified\n";
