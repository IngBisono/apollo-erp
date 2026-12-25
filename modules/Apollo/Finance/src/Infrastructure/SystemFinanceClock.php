<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\FinanceClock;
use DateTimeImmutable;

final readonly class SystemFinanceClock implements FinanceClock
{
    public function today(): BusinessDate
    {
        return BusinessDate::at(new DateTimeImmutable);
    }
}
