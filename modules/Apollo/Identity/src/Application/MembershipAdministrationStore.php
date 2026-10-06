<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

use Apollo\Identity\Domain\Membership;
use Apollo\Identity\Domain\MembershipChange;
use DateTimeImmutable;

interface MembershipAdministrationStore
{
    /** Serialize operator changes and lock canonical actors/targets before invoking the operation.
     * @param  list<int>  $userIds
     * @return array<string, mixed>
     */
    public function atomic(string $operatorId, array $userIds, callable $operation): array;

    public function linkedUser(int $userId, string $operatorId): bool;

    public function find(string $membershipId, string $operatorId): ?Membership;

    /** @return array{actor_user_id: int, fingerprint: string, result: array<string, mixed>}|null */
    public function previous(string $operationId, string $operatorId): ?array;

    public function save(Membership $membership): void;

    public function audit(int $actorUserId, string $actorMembershipId, MembershipChange $change, ?Membership $before, DateTimeImmutable $now): void;
}
