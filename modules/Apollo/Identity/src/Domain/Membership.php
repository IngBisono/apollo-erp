<?php

declare(strict_types=1);

namespace Apollo\Identity\Domain;

use DateTimeImmutable;
use InvalidArgumentException;

final readonly class Membership
{
    public function __construct(
        public string $id,
        public int $userId,
        public string $operatorId,
        public WorkProfile $profile,
        public int $packageVersion,
        public bool $active,
        public DateTimeImmutable $startsAt,
        public ?DateTimeImmutable $endsAt = null,
        public ?string $branchId = null,
        public ?AdditionalPackage $additionalPackage = null,
        public int $revision = 1,
        public ?string $supportTicket = null,
    ) {
        if ($id === '' || $userId < 1 || $operatorId === '' || $branchId === '' ||
            $revision < 1 || ($endsAt !== null && $endsAt <= $startsAt) ||
            ($additionalPackage !== null && ($profile !== WorkProfile::Reservations || $packageVersion !== 1))) {
            throw new InvalidArgumentException('Invalid membership.');
        }
        if ($profile === WorkProfile::TechnicalSupport
            ? ($endsAt === null || ! is_string($supportTicket) || ! preg_match('/^[A-Za-z0-9][A-Za-z0-9._\/-]{0,119}$/D', $supportTicket))
            : $supportTicket !== null) {
            throw new InvalidArgumentException('Technical support requires a ticket and explicit expiry.');
        }
    }

    public function isCurrent(DateTimeImmutable $now): bool
    {
        return $this->active && $now >= $this->startsAt && ($this->endsAt === null || $now < $this->endsAt);
    }

    /** @return list<Capability> */
    public function capabilities(): array
    {
        $base = array_values(array_filter(
            $this->profile->capabilities($this->packageVersion),
            fn (Capability $capability): bool => $this->branchId === null || ! $capability->isOperatorWide(),
        ));

        return $base === [] ? [] : [...$base, ...($this->additionalPackage?->capabilities() ?? [])];
    }

    public function requiresMfa(): bool
    {
        return $this->profile->requiresMfa() || $this->additionalPackage !== null;
    }

    /** @return array<string, mixed> */
    public function snapshot(): array
    {
        $snapshot = ['id'        => $this->id, 'user_id' => $this->userId, 'operator_id' => $this->operatorId,
            'profile'            => $this->profile->value, 'package_version' => $this->packageVersion,
            'additional_package' => $this->additionalPackage?->value, 'branch_id' => $this->branchId,
            'active'             => $this->active, 'starts_at' => $this->startsAt->format('c'),
            'ends_at'            => $this->endsAt?->format('c'), 'revision' => $this->revision];

        // Existing command fingerprints include this snapshot; preserve their bytes.
        return $this->supportTicket === null ? $snapshot : [...$snapshot, 'support_ticket' => $this->supportTicket];
    }
}
