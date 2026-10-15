<?php

declare(strict_types=1);

namespace Apollo\Platform\Contracts;

// Metadata from the registry, not a bearer capability or proof of OS identity.
final readonly class RegisteredOwnerPolicy
{
    public function __construct(
        public string $operatorId,
        public string $installationId,
        public string $principalId,
        public string $ownerReference,
        public string $policySha256,
        public string $registrationId,
    ) {}
}
