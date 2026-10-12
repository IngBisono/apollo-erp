<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\EnrollmentRejected;
use DateTimeImmutable;
use SensitiveParameter;

final readonly class MfaRecoveryChallengeConfirm
{
    public function __construct(private MfaRecoveryStore $store, private MfaRecoveryActivation $activation) {}

    /** Private, one-time result: the session adapter must never log or replay codes.
     * @return array{user_id:int, revision:int, fingerprint:string, recovery_codes:list<string>}
     */
    public function confirm(int $userId, string $operatorId, string $challengeId, string $sessionHash,
        #[SensitiveParameter] string $code): array
    {
        if ($userId < 1 || ! preg_match('/^[a-z0-9][a-z0-9-]{2,63}$/D', $operatorId) ||
            ! preg_match('/^[a-f0-9]{64}$/D', $sessionHash) ||
            ! preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/D', $challengeId)) {
            throw new AccessDenied;
        }
        $result = $this->store->atomic($operatorId, [$userId], function () use ($userId, $operatorId, $challengeId, $sessionHash, $code): array {
            $now = new DateTimeImmutable;
            $state = $this->store->state($userId);
            if (! $state->pending || $state->revision >= 2147483647 || ! $this->store->exclusiveUser($userId, $operatorId, $now)) {
                throw new AccessDenied;
            }
            $challenge = $this->store->challenge($userId, $operatorId, $state->revision);
            $grant = $this->store->grant($userId, $operatorId, $state->revision);
            if ($challenge === null || $challenge->id !== $challengeId || $grant === null || $grant->consumedAt != $challenge->issuedAt) {
                throw new AccessDenied;
            }
            $fingerprint = $this->activation->fingerprint($userId, $operatorId);
            $challenge->requireUsable($userId, $operatorId, $state->revision, $sessionHash, $fingerprint, $now);
            $this->store->recordChallengeAttempt($challenge);
            if (! $this->activation->verifyCode($challenge, $code)) {
                // Return normally so PostgreSQL commits the failed attempt; throw only after commit.
                return ['invalid_code' => true];
            }
            $completedAt = new DateTimeImmutable;
            $completed = $challenge->complete($userId, $operatorId, $state->revision, $sessionHash, $fingerprint, $completedAt);
            $this->store->completeChallenge($completed);
            $finished = $state->finish();
            $this->store->saveState($finished, $state->revision);
            $codes = $this->activation->activate($completed, $completedAt);

            return ['user_id' => $userId, 'revision' => $finished->revision,
                'fingerprint' => $this->activation->fingerprint($userId, $operatorId), 'recovery_codes' => $codes];
        });
        if (isset($result['invalid_code'])) {
            throw new EnrollmentRejected('invalid_code');
        }

        return $result;
    }
}
