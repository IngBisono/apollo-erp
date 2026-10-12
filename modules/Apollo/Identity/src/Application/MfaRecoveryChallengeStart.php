<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\MfaRecoveryChallenge;
use DateTimeImmutable;
use SensitiveParameter;

final readonly class MfaRecoveryChallengeStart
{
    public function __construct(private MfaRecoveryStore $store, private MfaRecoveryChallengeFactory $factory) {}

    // sessionHash is supplied by the trusted session adapter, never a request field.
    public function start(int $userId, string $operatorId, #[SensitiveParameter] string $password,
        #[SensitiveParameter] string $token, string $sessionHash): MfaRecoveryChallenge
    {
        if ($userId < 1 || ! preg_match('/^[a-z0-9][a-z0-9-]{2,63}$/D', $operatorId) ||
            ! preg_match('/^[a-f0-9]{64}$/D', $sessionHash)) {
            throw new AccessDenied;
        }
        $result = $this->store->atomic($operatorId, [$userId], function () use ($userId, $operatorId, $password, $token, $sessionHash): array {
            $this->factory->requirePassword($userId, $operatorId, $password);
            // Waiting for a lock or hashing a password must not preserve an old expiry checkpoint.
            $now = new DateTimeImmutable;
            $state = $this->store->state($userId);
            if (! $state->pending || ! $this->store->exclusiveUser($userId, $operatorId, $now)) {
                throw new AccessDenied;
            }
            $grant = $this->store->grant($userId, $operatorId, $state->revision);
            if ($grant === null) {
                throw new AccessDenied;
            }
            $consumed = $grant->consume($token, $userId, $operatorId, $state->revision, $now);
            $challenge = $this->factory->create($userId, $operatorId, $state->revision, $sessionHash, $now);
            $this->store->consumeGrant($consumed);
            $this->store->saveChallenge($challenge);

            return ['challenge' => $challenge];
        });

        return $result['challenge'];
    }
}
