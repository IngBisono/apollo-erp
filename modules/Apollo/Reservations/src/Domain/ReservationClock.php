<?php

declare(strict_types=1);

namespace Apollo\Reservations\Domain;

use DateTimeImmutable;

interface ReservationClock
{
    public function now(): DateTimeImmutable;
}
