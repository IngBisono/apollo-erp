<?php

declare(strict_types=1);

namespace Apollo\Identity\Domain;

enum AdditionalPackage: string
{
    case ReservationPaymentsV1 = 'reservation-payments:v1';

    /** @return list<Capability> */
    public function capabilities(): array
    {
        return [Capability::ReservationsCollectPayment];
    }
}
