<?php

declare(strict_types=1);

namespace Apollo\Rates\Contracts;

use Apollo\Rates\Domain\Money;
use Apollo\Rates\Domain\RateCharges;
use InvalidArgumentException;

/** Reproducible breakdown of an excursion rate. The same rate and quantities always give the same result. */
final class ExcursionRateQuote
{
    /** One unit per passenger at the largest passenger count. */
    public const MAX_UNITS = 2997;

    /**
     * An undeclared child or infant amount leaves the total as rule_pending; it is never estimated.
     *
     * @param  array{charge_unit: string, amount: string, child_amount: ?string, infant_amount: ?string, max_passengers: ?int, unit_capacity: ?int, ...}  $rate
     * @param  ?int  $units  Units to charge in a unit rate. Null takes the fewest that carry every passenger.
     * @return array{lines: list<array{concept: string, quantity: int, unit_amount: ?string, subtotal: ?string}>, total: ?string, total_status: string}
     */
    public static function calculate(array $rate, int $adults, int $children, int $infants, ?int $units = null): array
    {
        $passengers = min($adults, $children, $infants) < 0 ? 0 : Money::add(Money::add($adults, $children), $infants);
        if ($passengers < 1 || ($units !== null && $rate['charge_unit'] !== 'unit')) {
            throw new InvalidArgumentException('Invalid excursion quote quantities.');
        }

        return RateCharges::total(match ($rate['charge_unit']) {
            'person' => [
                ['adult', $adults, $rate['amount']],
                ['child', $children, $rate['child_amount']],
                ['infant', $infants, $rate['infant_amount']],
            ],
            'group' => [['group', self::group($rate['max_passengers'], $passengers), $rate['amount']]],
            'unit'  => [['unit', self::units($rate['unit_capacity'], $passengers, $units), $rate['amount']]],
            default => throw new InvalidArgumentException('Unsupported charge unit.'),
        });
    }

    /**
     * Requested units only price unit rates; a rate that needs more to carry everyone uses its own minimum.
     *
     * @param  array{charge_unit: string, amount: string, child_amount: ?string, infant_amount: ?string, max_passengers: ?int, unit_capacity: ?int, ...}  $rate
     * @return array{lines: list<array{concept: string, quantity: int, unit_amount: ?string, subtotal: ?string}>, total: ?string, total_status: string}
     */
    public static function forSearch(array $rate, ExcursionRateSearch $search): array
    {
        $quote = self::calculate($rate, $search->adults, $search->children, $search->infants);
        if ($rate['charge_unit'] !== 'unit' || $search->units === null || $search->units <= $quote['lines'][0]['quantity']) {
            return $quote;
        }

        return self::calculate($rate, $search->adults, $search->children, $search->infants, $search->units);
    }

    private static function group(?int $maxPassengers, int $passengers): int
    {
        if ($maxPassengers === null || $passengers > $maxPassengers) {
            throw new InvalidArgumentException('The group rate does not cover the passengers.');
        }

        return 1;
    }

    private static function units(?int $capacity, int $passengers, ?int $units): int
    {
        if ($capacity === null || $capacity < 1) {
            throw new InvalidArgumentException('Invalid unit capacity.');
        }
        $minimum = intdiv($passengers - 1, $capacity) + 1;
        if ($units !== null && $units < $minimum) {
            throw new InvalidArgumentException('The units do not cover the passengers.');
        }

        return $units ?? $minimum;
    }
}
