<?php

declare(strict_types=1);

namespace Apollo\Rates\Domain;

use InvalidArgumentException;

/** Exact amounts with two decimals, computed as integer cents. */
final class Money
{
    public const AMOUNT = '(?:0\.(?:0[1-9]|[1-9][0-9])|[1-9][0-9]{0,9}\.[0-9]{2})';

    public const AMOUNT_OR_FREE = '(?:0|[1-9][0-9]{0,9})\.[0-9]{2}';

    public static function isAmount(string $value): bool
    {
        return preg_match('/^'.self::AMOUNT.'$/D', $value) === 1;
    }

    /** A child or infant amount: null is undeclared and 0.00 is free. */
    public static function isAgeAmount(?string $value): bool
    {
        return $value === null || preg_match('/^'.self::AMOUNT_OR_FREE.'$/D', $value) === 1;
    }

    public static function cents(string $amount): int
    {
        if (preg_match('/^'.self::AMOUNT_OR_FREE.'$/D', $amount) !== 1) {
            throw new InvalidArgumentException('Invalid amount.');
        }

        return (int) str_replace('.', '', $amount);
    }

    public static function multiply(int $cents, int $quantity): int
    {
        return self::exact($cents * $quantity);
    }

    public static function add(int $left, int $right): int
    {
        return self::exact($left + $right);
    }

    public static function format(int $cents): string
    {
        return intdiv($cents, 100).'.'.str_pad((string) ($cents % 100), 2, '0', STR_PAD_LEFT);
    }

    /** PHP turns an overflowing integer operation into a float. */
    private static function exact(int|float $result): int
    {
        if (! is_int($result) || $result < 0) {
            throw new InvalidArgumentException('Amount out of range.');
        }

        return $result;
    }
}
