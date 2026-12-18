<?php

declare(strict_types=1);

namespace Apollo\Excursions\Domain;

use RuntimeException;

final class ExcursionConflict extends RuntimeException
{
    public function __construct(public readonly string $errorCode = 'conflict')
    {
        parent::__construct($errorCode);
    }
}
