<?php

declare(strict_types=1);

namespace Apollo\Rates\Domain;

use InvalidArgumentException;

final readonly class ExcursionTerms
{
    public const CHARGE_UNITS = ['person', 'group', 'unit'];

    public const MAX_PASSENGERS = 999;

    /** The amount is charged per adult, per group or per unit, depending on the charge unit. */
    public function __construct(
        public string $excursionId,
        public ?string $shiftId,
        public ?string $agencyId,
        public string $chargeUnit,
        public string $currency,
        public string $amount,
        public ?string $childAmount,
        public ?string $infantAmount,
        public ?int $maxPassengers,
        public ?string $unitName,
        public ?int $unitCapacity,
        public string $startsOn,
        public ?string $endsOn,
        public bool $active,
    ) {
        if (! TransferTerms::isId($excursionId) || ($shiftId !== null && ! TransferTerms::isId($shiftId))
            || ($agencyId !== null && ! TransferTerms::isId($agencyId))
            || ! in_array($chargeUnit, self::CHARGE_UNITS, true) || ! in_array($currency, TransferTerms::CURRENCIES, true)
            || ! Money::isAmount($amount) || ! Money::isAgeAmount($childAmount) || ! Money::isAgeAmount($infantAmount)
            || ($chargeUnit !== 'person' && ($childAmount !== null || $infantAmount !== null))
            || ($chargeUnit === 'group') !== ($maxPassengers !== null)
            || ($chargeUnit === 'unit') !== ($unitName !== null) || ($chargeUnit === 'unit') !== ($unitCapacity !== null)
            || ! self::isCapacity($maxPassengers) || ! self::isCapacity($unitCapacity)
            || ($unitName !== null && ! TransferTerms::isLabel($unitName))
            || ! TransferTerms::isPeriod($startsOn, $endsOn)) {
            throw new InvalidArgumentException('Invalid excursion rate terms.');
        }
    }

    /** @return array<string, string|int|bool|null> */
    public function fields(): array
    {
        return [
            'excursion_id'   => $this->excursionId, 'shift_id' => $this->shiftId, 'agency_id' => $this->agencyId,
            'charge_unit'    => $this->chargeUnit, 'currency' => $this->currency, 'amount' => $this->amount,
            'child_amount'   => $this->childAmount, 'infant_amount' => $this->infantAmount,
            'max_passengers' => $this->maxPassengers, 'unit_name' => $this->unitName, 'unit_capacity' => $this->unitCapacity,
            'starts_on'      => $this->startsOn, 'ends_on' => $this->endsOn, 'active' => $this->active,
        ];
    }

    private static function isCapacity(?int $value): bool
    {
        return $value === null || ($value >= 1 && $value <= self::MAX_PASSENGERS);
    }
}
