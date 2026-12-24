<?php

declare(strict_types=1);

namespace Apollo\Rates\Domain;

/** Adds the charges of a rate. An undeclared amount leaves the whole total pending; it is never estimated. */
final class RateCharges
{
    /**
     * @param  list<array{string, int, ?string}>  $charges
     * @return array{lines: list<array{concept: string, quantity: int, unit_amount: ?string, subtotal: ?string}>, total: ?string, total_status: string}
     */
    public static function total(array $charges): array
    {
        $lines = [];
        $total = 0;
        $pending = false;
        foreach ($charges as [$concept, $quantity, $amount]) {
            if ($quantity === 0) {
                continue;
            }
            $subtotal = $amount === null ? null : Money::multiply(Money::cents($amount), $quantity);
            $pending = $pending || $subtotal === null;
            $total = Money::add($total, $subtotal ?? 0);
            $lines[] = ['concept' => $concept, 'quantity' => $quantity, 'unit_amount' => $amount,
                'subtotal'        => $subtotal === null ? null : Money::format($subtotal)];
        }

        return ['lines'    => $lines, 'total' => $pending ? null : Money::format($total),
            'total_status' => $pending ? 'rule_pending' : 'calculated'];
    }
}
