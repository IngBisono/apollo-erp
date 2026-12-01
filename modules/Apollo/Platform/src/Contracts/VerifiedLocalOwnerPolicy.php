<?php

declare(strict_types=1);

namespace Apollo\Platform\Contracts;

// An attestation of a completed read, not a credential or a retained OS lock.
final readonly class VerifiedLocalOwnerPolicy
{
    public function __construct(
        public RegisteredOwnerPolicy $registration,
        public string $policyFile,
        public string $deliveryDirectory,
    ) {}
}
