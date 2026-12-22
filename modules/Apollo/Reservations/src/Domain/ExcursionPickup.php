<?php

declare(strict_types=1);

namespace Apollo\Reservations\Domain;

final class ExcursionPickup
{
    public static function isPending(?string $time, ?string $location): bool
    {
        return $time === null || $location === null;
    }
}
