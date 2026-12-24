<?php

declare(strict_types=1);

namespace Apollo\Rates\Contracts;

use Apollo\Rates\Domain\Money;
use Apollo\Rates\Domain\RateCharges;
use InvalidArgumentException;

/** Total of a transfer rate. The same rate and passengers always give the same result. */
final class TransferRateQuote
{
    /**
     * An undeclared child or infant amount leaves the total as rule_pending; it is never estimated.
     *
     * @param  array{charge_unit: string, amount: string, child_amount: ?string, infant_amount: ?string, ...}  $rate
     * @return array{lines: list<array{concept: string, quantity: int, unit_amount: ?string, subtotal: ?string}>, total: ?string, total_status: string}
     */
    public static function calculate(array $rate, int $adults, int $children, int $infants): array
    {
        if (min($adults, $children, $infants) < 0 || Money::add(Money::add($adults, $children), $infants) < 1) {
            throw new InvalidArgumentException('Invalid transfer quote quantities.');
        }

        return RateCharges::total(match ($rate['charge_unit']) {
            'service' => [['service', 1, $rate['amount']]],
            'person'  => [
                ['adult', $adults, $rate['amount']],
                ['child', $children, $rate['child_amount']],
                ['infant', $infants, $rate['infant_amount']],
            ],
            default => throw new InvalidArgumentException('Unsupported charge unit.'),
        });
    }
}
