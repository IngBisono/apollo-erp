<?php

declare(strict_types=1);

namespace Apollo\Rates\Domain;

use DateTimeImmutable;
use InvalidArgumentException;

final readonly class TransferTerms
{
    public const UUID = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';

    public const MODES = ['private', 'shared'];

    public const CHARGE_UNITS = ['service', 'person'];

    public const CURRENCIES = ['USD', 'DOP', 'EUR'];

    public function __construct(
        public string $originId,
        public string $zoneId,
        public string $mode,
        public string $vehicle,
        public int $maxPassengers,
        public string $chargeUnit,
        public string $currency,
        public string $amount,
        public string $startsOn,
        public ?string $endsOn,
        public ?string $agencyId,
        public bool $active,
        public bool $appliesBothDirections = false,
        public ?string $childAmount = null,
        public ?string $infantAmount = null,
    ) {
        if (! self::isId($originId) || ! self::isId($zoneId) || ($agencyId !== null && ! self::isId($agencyId))
            || ! in_array($mode, self::MODES, true) || ! in_array($chargeUnit, self::CHARGE_UNITS, true)
            || ! in_array($currency, self::CURRENCIES, true) || $maxPassengers < 1 || $maxPassengers > 2147483647
            || ! Money::isAmount($amount) || ! Money::isAgeAmount($childAmount) || ! Money::isAgeAmount($infantAmount)
            || ($chargeUnit !== 'person' && ($childAmount !== null || $infantAmount !== null))
            || ! self::isLabel($vehicle) || ! self::isPeriod($startsOn, $endsOn)) {
            throw new InvalidArgumentException('Invalid transfer rate terms.');
        }
    }

    public static function isId(string $value): bool
    {
        return preg_match('/^'.self::UUID.'$/D', $value) === 1;
    }

    public static function isDate(string $value): bool
    {
        if (preg_match('/^(?!0000)[0-9]{4}-[0-9]{2}-[0-9]{2}$/D', $value) !== 1) {
            return false;
        }
        $date = DateTimeImmutable::createFromFormat('!Y-m-d', $value);

        return $date !== false && $date->format('Y-m-d') === $value;
    }

    /** A visible name of a vehicle or unit. */
    public static function isLabel(string $value): bool
    {
        return mb_strlen($value) <= 80 && preg_match('/[^\s\p{Z}\p{M}]/u', $value) === 1
            && preg_match('/[\x{0000}-\x{001f}\x{007f}-\x{009f}]/u', $value) !== 1;
    }

    /** The end date is exclusive. */
    public static function isPeriod(string $startsOn, ?string $endsOn): bool
    {
        return self::isDate($startsOn) && ($endsOn === null || (self::isDate($endsOn) && $endsOn > $startsOn));
    }

    public function withAgeAmounts(?string $childAmount, ?string $infantAmount): self
    {
        return new self($this->originId, $this->zoneId, $this->mode, $this->vehicle, $this->maxPassengers, $this->chargeUnit,
            $this->currency, $this->amount, $this->startsOn, $this->endsOn, $this->agencyId, $this->active,
            $this->appliesBothDirections, $childAmount, $infantAmount);
    }

    public function fields(): array
    {
        return [
            'origin_id'               => $this->originId, 'zone_id' => $this->zoneId, 'mode' => $this->mode,
            'vehicle'                 => $this->vehicle, 'max_passengers' => $this->maxPassengers, 'charge_unit' => $this->chargeUnit,
            'currency'                => $this->currency, 'amount' => $this->amount, 'starts_on' => $this->startsOn,
            'ends_on'                 => $this->endsOn, 'agency_id' => $this->agencyId, 'active' => $this->active,
            'applies_both_directions' => $this->appliesBothDirections,
            'child_amount'            => $this->childAmount, 'infant_amount' => $this->infantAmount,
        ];
    }
}
