<?php

declare(strict_types=1);

namespace Apollo\Rates\Contracts;

use Apollo\Rates\Domain\TransferTerms;
use InvalidArgumentException;

final readonly class SupplierExcursionSearch
{
    public ExcursionRateSearch $service;

    /** @param ?int $units Units to charge in a unit rate. Null takes the fewest that carry every passenger. */
    public function __construct(
        public string $supplierId,
        string $excursionId,
        string $shiftId,
        string $date,
        int $adults,
        int $children,
        int $infants,
        ?int $units = null,
    ) {
        if (! TransferTerms::isId($supplierId)) {
            throw new InvalidArgumentException('Invalid supplier excursion search.');
        }
        $this->service = new ExcursionRateSearch($excursionId, $shiftId, $date, $adults, $children, $infants, null, $units);
    }
}
