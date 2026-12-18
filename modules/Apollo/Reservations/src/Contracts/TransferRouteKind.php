<?php

declare(strict_types=1);

namespace Apollo\Reservations\Contracts;

enum TransferRouteKind: string
{
    case Arrival = 'arrival';
    case Departure = 'departure';
    case Interport = 'interport';
    case Local = 'local';

    public static function classify(string $originType, string $destinationType): self
    {
        $fromPort = in_array($originType, ['airport', 'seaport'], true);
        $toPort = in_array($destinationType, ['airport', 'seaport'], true);

        return match ([$fromPort, $toPort]) {
            [true, false] => self::Arrival,
            [false, true] => self::Departure,
            [true, true]  => self::Interport,
            default       => self::Local,
        };
    }
}
