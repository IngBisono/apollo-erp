<?php

declare(strict_types=1);

namespace Apollo\Reservations\Contracts;

enum RouteWithdrawalCause: string
{
    case RouteRemoved = 'route_removed';
    case ReservationSuspended = 'reservation_suspended';
    case ReservationCancelled = 'reservation_cancelled';
}
