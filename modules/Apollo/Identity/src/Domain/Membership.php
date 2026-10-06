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
    ) {
        if ($id === '' || $userId < 1 || $operatorId === '' || $branchId === '' ||
            ($endsAt !== null && $endsAt <= $startsAt)) {
            throw new InvalidArgumentException('Invalid membership.');
        }
    }

    public function isCurrent(DateTimeImmutable $now): bool
    {
        return $this->active && $now >= $this->startsAt && ($this->endsAt === null || $now < $this->endsAt);
    }
}
