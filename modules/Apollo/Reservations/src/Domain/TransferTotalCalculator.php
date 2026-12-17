<?php

declare(strict_types=1);

namespace Apollo\Reservations\Domain;

use InvalidArgumentException;

/**
 * Single extension point for transfer pricing rules (including future child/infant pricing).
 */
final class TransferTotalCalculator
{
    private const AMOUNT_PATTERN = '/^(?:0\.(?:0[1-9]|[1-9][0-9])|[1-9][0-9]{0,9}\.[0-9]{2})$/D';

    /** @return array{total: ?string, total_status: string} */
    public static function calculate(string $chargeUnit, string $amount, int $adults, int $children, int $infants): array
    {
        if (preg_match(self::AMOUNT_PATTERN, $amount) !== 1 || $adults < 0 || $children < 0 || $infants < 0 || ($adults + $children + $infants) < 1) {
            throw new InvalidArgumentException('Invalid transfer total inputs.');
        }
        if ($chargeUnit === 'service') {
            return ['total' => $amount, 'total_status' => 'calculated'];
        }
        if ($chargeUnit !== 'person') {
            throw new InvalidArgumentException('Unsupported charge unit.');
        }
        // Owner decision pending on child/infant pricing; never invent a discount or surcharge.
        if ($children > 0 || $infants > 0) {
            return ['total' => null, 'total_status' => 'rule_pending'];
        }

        $cents = (int) str_replace('.', '', $amount);
        $totalCents = $cents * $adults;

        return [
            'total'        => intdiv($totalCents, 100).'.'.str_pad((string) ($totalCents % 100), 2, '0', STR_PAD_LEFT),
            'total_status' => 'calculated',
        ];
    }
}
