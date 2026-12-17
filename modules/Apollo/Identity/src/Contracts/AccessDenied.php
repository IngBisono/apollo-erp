<?php

declare(strict_types=1);

namespace Apollo\Identity\Contracts;

use RuntimeException;

class AccessDenied extends RuntimeException
{
    public function __construct()
    {
        parent::__construct('Acceso no autorizado.');
    }
}
