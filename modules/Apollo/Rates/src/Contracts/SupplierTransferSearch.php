<?php

declare(strict_types=1);

namespace Apollo\Rates\Contracts;

use Apollo\Rates\Domain\TransferTerms;
use InvalidArgumentException;

final readonly class SupplierTransferSearch
{
    public TransferRateSearch $service;

    /** @param string $originId Port or airport of the route, whichever its direction. */
    public function __construct(
        public string $supplierId,
        string $originId,
        string $zoneId,
        string $date,
        string $mode,
        public int $adults,
        public int $children,
        public int $infants,
        string $direction = TransferRateSearch::DIRECTION_ARRIVAL,
    ) {
        if (! TransferTerms::isId($supplierId) || min($adults, $children, $infants) < 0) {
            throw new InvalidArgumentException('Invalid supplier transfer search.');
        }
        $this->service = new TransferRateSearch($originId, $zoneId, $date, $mode, $adults + $children + $infants, null, $direction);
    }
}
