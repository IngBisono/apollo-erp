<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

use RuntimeException;

final class OperationStateConflict extends RuntimeException
{
    public function __construct(public readonly string $errorCode = 'invalid_transition')
    {
        parent::__construct($errorCode);
    }
}
