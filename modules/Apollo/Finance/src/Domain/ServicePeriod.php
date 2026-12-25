<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

use InvalidArgumentException;

/** Days of service that somebody reads at once, both included. */
final readonly class ServicePeriod
{
    private const MAX_DAYS = 92;

    public function __construct(public BusinessDate $from, public BusinessDate $to)
    {
        // Both are days without a clock, so every one of them has 86400 seconds.
        $days = intdiv((int) strtotime($to->value.' UTC') - (int) strtotime($from->value.' UTC'), 86400) + 1;
        if ($days < 1 || $days > self::MAX_DAYS) {
            throw new InvalidArgumentException('Invalid period.');
        }
    }
}
