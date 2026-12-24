<?php

declare(strict_types=1);

namespace Apollo\Rates\Contracts;

use Apollo\Rates\Domain\ExcursionTerms;
use Apollo\Rates\Domain\TransferTerms;
use InvalidArgumentException;

/** Requested units only price unit rates; a rate that needs more to carry everyone uses its own minimum. */
final readonly class ExcursionRateSearch
{
    public function __construct(
        public string $excursionId,
        public string $shiftId,
        public string $date,
        public int $adults,
        public int $children,
        public int $infants,
        public ?string $agencyId = null,
        public ?int $units = null,
    ) {
        if (! TransferTerms::isId($excursionId) || ! TransferTerms::isId($shiftId) || ! TransferTerms::isDate($date)
            || ($agencyId !== null && ! TransferTerms::isId($agencyId))
            || min($adults, $children, $infants) < 0 || max($adults, $children, $infants) > ExcursionTerms::MAX_PASSENGERS
            || ($units !== null && ($units < 1 || $units > ExcursionRateQuote::MAX_UNITS))
            || $this->passengers() < 1) {
            throw new InvalidArgumentException('Invalid excursion rate search.');
        }
    }

    public function passengers(): int
    {
        return $this->adults + $this->children + $this->infants;
    }
}
