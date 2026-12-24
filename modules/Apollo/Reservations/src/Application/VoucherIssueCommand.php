<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use Apollo\Reservations\Domain\ReservationText;
use InvalidArgumentException;

final readonly class VoucherIssueCommand
{
    public function __construct(public string $reservationId, public string $operationId, public int $expectedRevision)
    {
        if (! ReservationText::isId($reservationId) || ! ReservationText::isId($operationId) || $expectedRevision < 1) {
            throw new InvalidArgumentException('Invalid voucher issue.');
        }
    }
}
