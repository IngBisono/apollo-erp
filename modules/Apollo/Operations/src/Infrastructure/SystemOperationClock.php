<?php

declare(strict_types=1);

namespace Apollo\Operations\Infrastructure;

use Apollo\Operations\Domain\OperationClock;
use Apollo\Operations\Domain\OperationText;
use DateTimeImmutable;
use DateTimeZone;

final readonly class SystemOperationClock implements OperationClock
{
    public function now(): DateTimeImmutable
    {
        return new DateTimeImmutable('now', new DateTimeZone(OperationText::BUSINESS_TIMEZONE));
    }
}
