<?php

declare(strict_types=1);

namespace Apollo\Rates\Contracts;

use Apollo\Rates\Domain\ExcursionTerms;
use Apollo\Rates\Domain\TransferTerms;
use InvalidArgumentException;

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
    ) {
        if (! TransferTerms::isId($excursionId) || ! TransferTerms::isId($shiftId) || ! TransferTerms::isDate($date)
            || ($agencyId !== null && ! TransferTerms::isId($agencyId))
            || min($adults, $children, $infants) < 0 || max($adults, $children, $infants) > ExcursionTerms::MAX_PASSENGERS
            || $this->passengers() < 1) {
            throw new InvalidArgumentException('Invalid excursion rate search.');
        }
    }

    public function passengers(): int
    {
        return $this->adults + $this->children + $this->infants;
    }
}
