<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

/** Complete replacement values of a driver or a vehicle. */
interface FleetInput
{
    public function kind(): FleetKind;

    /** @return array<string, mixed> */
    public function toArray(): array;
}
