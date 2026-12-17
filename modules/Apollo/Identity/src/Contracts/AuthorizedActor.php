<?php

declare(strict_types=1);

namespace Apollo\Identity\Contracts;

final readonly class AuthorizedActor
{
    public function __construct(
        public int $userId,
        public string $membershipId,
        public string $operatorId,
        public ?string $branchId,
    ) {}
}
