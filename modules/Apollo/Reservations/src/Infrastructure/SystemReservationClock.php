<?php

declare(strict_types=1);

namespace Apollo\Reservations\Infrastructure;

use Apollo\Reservations\Domain\ReservationClock;
use DateTimeImmutable;

final readonly class SystemReservationClock implements ReservationClock
{
    public function now(): DateTimeImmutable
    {
        return new DateTimeImmutable('now');
    }
}
