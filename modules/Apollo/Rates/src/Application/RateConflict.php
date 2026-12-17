<?php

declare(strict_types=1);

namespace Apollo\Rates\Application;

use RuntimeException;

final class RateConflict extends RuntimeException
{
    public function __construct(public readonly ?string $existingId = null)
    {
        parent::__construct('Transfer rate conflict.');
    }
}
