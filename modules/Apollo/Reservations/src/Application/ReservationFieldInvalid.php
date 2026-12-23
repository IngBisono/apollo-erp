<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use InvalidArgumentException;

final class ReservationFieldInvalid extends InvalidArgumentException
{
    public function __construct(public readonly string $field)
    {
        parent::__construct('Invalid reservation field.');
    }
}
