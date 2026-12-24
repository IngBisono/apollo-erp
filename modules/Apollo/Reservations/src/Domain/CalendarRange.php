<?php

declare(strict_types=1);

namespace Apollo\Reservations\Domain;

use DateTimeImmutable;
use DateTimeZone;
use InvalidArgumentException;

/** An inclusive range of America/Santo_Domingo business dates. */
final readonly class CalendarRange
{
    /** Six full weeks, the most a month grid shows. */
    public const MAX_DAYS = 42;

    /** @var non-empty-list<string> */
    public array $dates;

    public function __construct(public string $from, public string $to)
    {
        if (! ReservationText::isDate($from) || ! ReservationText::isDate($to) || $from > $to) {
            throw new InvalidArgumentException('Invalid calendar range.');
        }
        $day = new DateTimeImmutable($from, new DateTimeZone('UTC'));
        $dates = [$from];
        while (end($dates) !== $to) {
            if (count($dates) === self::MAX_DAYS) {
                throw new InvalidArgumentException('The calendar range is too long.');
            }
            $day = $day->modify('+1 day');
            $dates[] = $day->format('Y-m-d');
        }
        $this->dates = $dates;
    }
}
