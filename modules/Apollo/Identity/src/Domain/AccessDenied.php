<?php

declare(strict_types=1);

namespace Apollo\Identity\Domain;

use RuntimeException;

final class AccessDenied extends RuntimeException
{
    public function __construct()
    {
        parent::__construct('Acceso no autorizado.');
    }
}
