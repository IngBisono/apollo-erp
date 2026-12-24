<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

enum FleetKind: string
{
    case Driver = 'drivers';
    case Vehicle = 'vehicles';
}
