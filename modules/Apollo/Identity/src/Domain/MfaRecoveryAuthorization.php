<?php

declare(strict_types=1);

namespace Apollo\Identity\Domain;

use DateTimeImmutable;
use InvalidArgumentException;

final readonly class MfaRecoveryAuthorization
{
    public function __construct(
        public string $operationId,
        public int $targetUserId,
        public int $expectedRevision,
        public string $reason,
        public string $evidenceReference,
    ) {
        if (! preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D', $operationId) ||
            $targetUserId < 1 || $expectedRevision < 0 || $expectedRevision >= 2147483647 ||
            trim($reason) !== $reason || $reason === '' || strlen($reason) > 2000 || str_contains($reason, "\0") ||
            trim($evidenceReference) !== $evidenceReference || $evidenceReference === '' ||
            strlen($evidenceReference) > 200 || preg_match('/[\x00-\x1f\x7f]/', $evidenceReference)) {
            throw new InvalidArgumentException('Invalid MFA recovery authorization.');
        }
    }

    public function requireAllowed(Membership $actor, string $operatorId, DateTimeImmutable $now): void
    {
        // Factors belong to the whole canonical account, not one branch grant.
        // Actual session MFA and exclusive account ownership are checked inside
        // the persistence transaction; a domain membership cannot attest either.
        if ($actor->userId === $this->targetUserId || $actor->operatorId !== $operatorId ||
            $actor->profile !== WorkProfile::Administrator || $actor->branchId !== null ||
            ! $actor->isCurrent($now) || ! in_array(Capability::MembersManage, $actor->capabilities(), true)) {
            throw new AccessDenied;
        }
    }

    public function fingerprint(string $operatorId): string
    {
        return hash('sha256', json_encode([$operatorId, $this->operationId, $this->targetUserId,
            $this->expectedRevision, $this->reason, $this->evidenceReference], JSON_THROW_ON_ERROR));
    }
}
