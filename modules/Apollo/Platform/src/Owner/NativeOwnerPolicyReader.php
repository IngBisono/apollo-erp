<?php

declare(strict_types=1);

namespace Apollo\Platform\Owner;

interface NativeOwnerPolicyReader
{
    /** @return array{principal_id: string, policy_file: string, delivery_directory: string, policy_bytes: string} */
    public function read(string $principalId, string $absolutePolicyFile): array;
}
