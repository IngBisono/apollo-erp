<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

use Apollo\Identity\Domain\MfaRecoveryAuthorization;
use Apollo\Identity\Domain\MfaRecoveryGrant;
use Apollo\Identity\Domain\MfaRecoveryState;
use Apollo\Identity\Domain\OwnerMfaRecoveryActor;
use DateTimeImmutable;

interface OwnerMfaRecoveryStore
{
    /** Operator-first, ordered canonical-user locks, including all relevant administrator identities.
     * Share the transaction with revocation/state/grant/audit; resolve and revalidate eligibility under locks.
     *
     * @return array<string, mixed>
     */
    public function atomic(string $operatorId, int $targetUserId, callable $operation): array;

    /** Active identity with a current membership and no foreign membership, even historical/inactive. */
    public function exclusiveUser(int $userId, string $operatorId, DateTimeImmutable $now): bool;

    /** Active, current, global administrator with an authorized package, and exactly one distinct such user.
     * Never discount another administrator for missing MFA or pending recovery.
     */
    public function soleAdministrator(int $userId, string $operatorId, DateTimeImmutable $now): bool;

    public function state(int $userId): MfaRecoveryState;

    public function saveState(MfaRecoveryState $state, int $expectedRevision): void;

    /** Metadata only; conflict on an HTTP actor or a foreign operator rather than adopting its operation.
     * @return array{fingerprint:string,user_id:int,revision:int}|null
     */
    public function previous(string $operationId, string $operatorId): ?array;

    public function grant(int $userId, string $operatorId, int $revision): ?MfaRecoveryGrant;

    /** Persist local_owner provenance and constance atomically, with only the canonical token hash.
     * The owner is not an ERP user/membership and must never be recorded as the beneficiary actor.
     */
    public function saveGrant(MfaRecoveryGrant $grant, MfaRecoveryAuthorization $authorization,
        OwnerMfaRecoveryActor $actor): void;
}
