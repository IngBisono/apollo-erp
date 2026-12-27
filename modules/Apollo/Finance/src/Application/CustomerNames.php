<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Parties\Contracts\AgencyDirectory;
use Apollo\Reservations\Contracts\BillableServices;

/** Who pays: an agency or, in a direct sale, the holder of the reservation. */
final readonly class CustomerNames
{
    public function __construct(private AgencyDirectory $agencies, private BillableServices $services) {}

    public function of(AuthorizedActor $actor, ?string $agencyId, ?string $reservationId): string
    {
        if ($agencyId !== null) {
            // Money owed by an agency that is no longer active is still received.
            $name = ($this->agencies->agency($actor->operatorId, $agencyId) ?? throw new FinanceNotFound)['name'] ?? '';

            return trim($name) !== '' ? $name : throw new FinanceConflict('The agency has no name.');
        }
        $owner = $this->services->customer($actor->operatorId, $actor->branchId, (string) $reservationId) ?? throw new FinanceNotFound;

        return $owner['agency_id'] === null ? $owner['holder_name'] : throw new FinanceConflict('The reservation belongs to an agency.');
    }
}
