<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

use Apollo\Identity\Domain\MfaRecoveryAuthorization;
use Apollo\Identity\Domain\MfaRecoveryChallenge;
use Apollo\Identity\Domain\MfaRecoveryGrant;
use Apollo\Identity\Domain\MfaRecoveryState;
use DateTimeImmutable;

interface MfaRecoveryStore
{
    /** Uses the same operator-first, ordered canonical-user locks as membership administration.
     * @param  list<int>  $userIds
     * @return array<string, mixed>
     */
    public function atomic(string $operatorId, array $userIds, callable $operation): array;

    public function exclusiveUser(int $userId, string $operatorId, DateTimeImmutable $now): bool;

    public function state(int $userId): MfaRecoveryState;

    public function saveState(MfaRecoveryState $state, int $expectedRevision): void;

    public function saveGrant(MfaRecoveryGrant $grant, MfaRecoveryAuthorization $authorization,
        int $actorUserId, string $actorMembershipId): void;

    public function grant(int $userId, string $operatorId, int $revision): ?MfaRecoveryGrant;

    public function consumeGrant(MfaRecoveryGrant $consumed): void;

    public function saveChallenge(MfaRecoveryChallenge $challenge): void;

    public function challenge(int $userId, string $operatorId, int $revision): ?MfaRecoveryChallenge;

    public function recordChallengeAttempt(MfaRecoveryChallenge $challenge): void;

    public function completeChallenge(MfaRecoveryChallenge $challenge): void;

    public function pruneChallenges(string $operatorId, DateTimeImmutable $now): void;

    /** Metadata only: an identical replay must never reveal or recreate the token.
     * @return array{actor_user_id: int, fingerprint: string, user_id: int, revision: int}|null
     */
    public function previous(string $operationId, string $operatorId): ?array;
}
