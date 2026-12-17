<?php

declare(strict_types=1);

namespace Apollo\Operations\Application;

use RuntimeException;

final class OperationConflict extends RuntimeException
{
    public function __construct(public readonly string $errorCode = 'conflict')
    {
        parent::__construct($errorCode);
    }
}
