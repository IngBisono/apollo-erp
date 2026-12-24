<?php

declare(strict_types=1);

namespace Apollo\Reservations\Domain;

use InvalidArgumentException;

final readonly class ReservationSearch
{
    public const MIN_LENGTH = 2;

    public const MAX_LENGTH = 160;

    public function __construct(
        public SearchCriterion $criterion,
        public string $text,
        public ?string $destinationText = null,
    ) {
        if (($criterion === SearchCriterion::OriginDestination) !== ($destinationText !== null)) {
            throw new InvalidArgumentException('Only the origin and destination criterion takes a second text.');
        }
        foreach ([$text, $destinationText] as $value) {
            if ($value !== null && (! ReservationText::isVisibleLine($value, self::MAX_LENGTH)
                || mb_strlen((string) preg_replace('/[\s\p{Z}\p{M}]+/u', '', $value)) < self::MIN_LENGTH)) {
                throw new InvalidArgumentException('Invalid search text.');
            }
        }
    }
}
