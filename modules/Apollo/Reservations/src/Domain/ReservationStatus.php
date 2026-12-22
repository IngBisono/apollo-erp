<?php

declare(strict_types=1);

namespace Apollo\Reservations\Domain;

enum ReservationStatus: string
{
    case Active = 'active';
    case Suspended = 'suspended';
    case Cancelled = 'cancelled';

    public function canBecome(self $target): bool
    {
        return match ($this) {
            self::Active    => $target !== self::Active,
            self::Suspended => $target !== self::Suspended,
            self::Cancelled => false,
        };
    }
}
