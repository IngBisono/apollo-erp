<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use RuntimeException;

final class ReservationConflict extends RuntimeException
{
    public function __construct(public readonly string $errorCode = 'conflict')
    {
        parent::__construct($errorCode);
    }
}
