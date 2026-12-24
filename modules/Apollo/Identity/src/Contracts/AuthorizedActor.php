<?php

declare(strict_types=1);

namespace Apollo\Identity\Contracts;

final readonly class AuthorizedActor
{
    /** @param list<string> $capabilities */
    public function __construct(
        public int $userId,
        public string $membershipId,
        public string $operatorId,
        public ?string $branchId,
        public array $capabilities = [],
    ) {}

    public function allows(string $capability): bool
    {
        return in_array($capability, $this->capabilities, true);
    }
}
