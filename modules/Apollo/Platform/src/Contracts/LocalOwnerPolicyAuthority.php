<?php

declare(strict_types=1);

namespace Apollo\Platform\Contracts;

interface LocalOwnerPolicyAuthority
{
    public function current(): VerifiedLocalOwnerPolicy;
}
