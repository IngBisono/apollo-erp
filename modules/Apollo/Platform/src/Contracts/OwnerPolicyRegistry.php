<?php

declare(strict_types=1);

namespace Apollo\Platform\Contracts;

interface OwnerPolicyRegistry
{
    // Revalidate the protected dedicated installation on every read. This does
    // not authenticate the caller's OS principal or the policy file itself.
    public function current(): RegisteredOwnerPolicy;
}
