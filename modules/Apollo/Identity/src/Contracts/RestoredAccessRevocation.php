<?php

declare(strict_types=1);

namespace Apollo\Identity\Contracts;

interface RestoredAccessRevocation
{
    /**
     * Revoke installation-wide access artifacts in the caller's offline transaction.
     *
     * @return array<string, int> Counts only, suitable for the activation receipt.
     */
    public function revoke(): array;
}
