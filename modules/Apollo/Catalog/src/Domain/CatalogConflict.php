<?php

declare(strict_types=1);

namespace Apollo\Catalog\Domain;

use RuntimeException;

final class CatalogConflict extends RuntimeException
{
    public function __construct(public readonly ?string $existingId = null)
    {
        parent::__construct('Conflicto de catálogo.');
    }
}
