<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

use InvalidArgumentException;

/** Exact amounts with two decimals, held as integer cents. */
final class Cents
{
    public const AMOUNT = '(?:0|[1-9][0-9]{0,9})\.[0-9]{2}';

    public static function parse(string $amount): int
    {
        if (preg_match('/^'.self::AMOUNT.'$/D', $amount) !== 1) {
            throw new InvalidArgumentException('Invalid amount.');
        }

        return (int) str_replace('.', '', $amount);
    }

    /** Balances and differences, that may be negative and larger than one amount. */
    public static function signed(string $amount): int
    {
        if (preg_match('/^-?(?:0|[1-9][0-9]{0,15})\.[0-9]{2}$/D', $amount) !== 1) {
            throw new InvalidArgumentException('Invalid amount.');
        }

        return (int) str_replace('.', '', $amount);
    }

    public static function format(int $cents): string
    {
        return ($cents < 0 ? '-' : '').intdiv(abs($cents), 100).'.'.str_pad((string) (abs($cents) % 100), 2, '0', STR_PAD_LEFT);
    }
}
