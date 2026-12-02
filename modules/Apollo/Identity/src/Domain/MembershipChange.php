<?php

declare(strict_types=1);

namespace Apollo\Identity\Domain;

use DateTimeImmutable;
use InvalidArgumentException;

final readonly class MembershipChange
{
    public function __construct(
        public string $operationId,
        public Membership $desired,
        public int $expectedRevision,
        public string $reason,
    ) {
        if (! preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D', $operationId) ||
            ! preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D', $desired->id) ||
            $expectedRevision < 0 || $expectedRevision >= 2147483647 || $desired->revision !== $expectedRevision + 1 ||
            trim($reason) === '' || strlen($reason) > 2000 || $desired->capabilities() === []) {
            throw new InvalidArgumentException('Invalid membership change.');
        }
    }

    public function requireAllowed(Membership $actor, ?Membership $before, DateTimeImmutable $now): void
    {
        if ($before !== null && (($before->profile === WorkProfile::TechnicalSupport) !== ($this->desired->profile === WorkProfile::TechnicalSupport))) {
            throw new AccessDenied;
        }
        // Managing other users never permits self-elevation through a second membership.
        if ($actor->userId === $this->desired->userId ||
            ($before !== null && ($before->userId !== $this->desired->userId || $before->operatorId !== $this->desired->operatorId))) {
            throw new AccessDenied;
        }
        if (($before === null ? 0 : $before->revision) !== $this->expectedRevision) {
            throw new MembershipConflict;
        }
        if ($this->desired->active && $actor->endsAt !== null && ($this->desired->endsAt === null || $this->desired->endsAt > $actor->endsAt)) {
            throw new AccessDenied;
        }
        // A temporary administrator cannot turn a dated mandate into permanent authority.
        if ($this->desired->active && $this->desired->endsAt !== null && $this->desired->endsAt <= $now) {
            throw new InvalidArgumentException('Active membership already expired.');
        }
        foreach ($this->desired->capabilities() as $capability) {
            if (! in_array($capability, $actor->capabilities(), true)) {
                throw new AccessDenied;
            }
        }
    }

    public function fingerprint(): string
    {
        return hash('sha256', json_encode([$this->desired->snapshot(), $this->expectedRevision, $this->reason], JSON_THROW_ON_ERROR));
    }
}
