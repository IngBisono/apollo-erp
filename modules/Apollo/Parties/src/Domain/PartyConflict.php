<?php

declare(strict_types=1);

namespace Apollo\Parties\Domain;

use RuntimeException;

final class PartyConflict extends RuntimeException
{
    public function __construct(public readonly ?int $existingPartnerId = null)
    {
        parent::__construct('Conflicto de catálogo de terceros.');
    }
}
