<?php

declare(strict_types=1);

namespace Apollo\Catalog\Domain;

use InvalidArgumentException;

enum PlaceType: string
{
    case Airport = 'airport';
    case Seaport = 'seaport';
    case Lodging = 'lodging';
    case PointOfInterest = 'point_of_interest';

    public function requireCompatible(?string $iataCode, bool $hasZone): void
    {
        if (($iataCode !== null && ($this !== self::Airport || ! preg_match('/^[A-Z]{3}$/D', $iataCode))) ||
            ($hasZone && ($this === self::Airport || $this === self::Seaport))) {
            throw new InvalidArgumentException('Invalid IATA code or zone for this place type.');
        }
    }
}
