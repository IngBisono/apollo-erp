<?php

declare(strict_types=1);

namespace Apollo\Rates\Contracts;

use Apollo\Rates\Domain\TransferTerms;
use InvalidArgumentException;

final readonly class TransferRateSearch
{
    public const DIRECTION_ARRIVAL = 'arrival';

    public const DIRECTION_DEPARTURE = 'departure';

    public const DIRECTIONS = [self::DIRECTION_ARRIVAL, self::DIRECTION_DEPARTURE];

    public function __construct(
        public string $originId,
        public string $zoneId,
        public string $date,
        public string $mode,
        public int $passengers,
        public ?string $agencyId = null,
        public string $direction = self::DIRECTION_ARRIVAL,
    ) {
        if (! TransferTerms::isId($originId) || ! TransferTerms::isId($zoneId) ||
            ($agencyId !== null && ! TransferTerms::isId($agencyId)) || ! in_array($mode, TransferTerms::MODES, true) ||
            $passengers < 1 || $passengers > 2147483647 || ! TransferTerms::isDate($date) ||
            ! in_array($direction, self::DIRECTIONS, true)) {
            throw new InvalidArgumentException('Invalid transfer rate search.');
        }
    }
}
