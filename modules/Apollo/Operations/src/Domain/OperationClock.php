<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

use DateTimeImmutable;

interface OperationClock
{
    public function now(): DateTimeImmutable;
}
