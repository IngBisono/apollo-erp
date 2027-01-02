<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

use InvalidArgumentException;

final class FinanceText
{
    public const UUID = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';

    public const BRANCH = '[a-z0-9][a-z0-9-]{2,63}';

    public const ROLE = '[a-z][a-z0-9_]{1,39}';

    public static function isId(string $value): bool
    {
        return preg_match('/^'.self::UUID.'$/D', $value) === 1;
    }

    public static function isBranch(string $value): bool
    {
        return preg_match('/^'.self::BRANCH.'$/D', $value) === 1;
    }

    public static function isRole(string $value): bool
    {
        return preg_match('/^'.self::ROLE.'$/D', $value) === 1;
    }

    /** A single visible line without control characters. */
    public static function line(string $value, int $maxLength): string
    {
        $line = trim(preg_replace('/[ \p{Z}]+/u', ' ', $value) ?? '');
        if ($line === '' || mb_strlen($line) > $maxLength || preg_match('/[^\s\p{Z}\p{M}]/u', $line) !== 1
            || preg_match('/[\x{0000}-\x{001f}\x{007f}-\x{009f}]/u', $line) === 1) {
            throw new InvalidArgumentException('Invalid text.');
        }

        return $line;
    }

    /** Strips Unicode format characters before normalizing a free-text justification. */
    public static function reason(string $value, int $maxLength = 500): string
    {
        return self::line(preg_replace('/\p{Cf}/u', '', $value) ?? '', $maxLength);
    }

    /** Canonical comparison key ignoring case, whitespace and Unicode format characters. */
    public static function key(string $value): string
    {
        return mb_strtoupper((string) preg_replace('/[\s\p{Z}\p{Cf}]+/u', '', $value));
    }

    /** A whole card number must never be kept: thirteen to nineteen digits of a card network that satisfy its check digit. */
    public static function isCardNumber(string $reference): bool
    {
        preg_match_all('/(?<!\d)[3-6](?:[ -]?\d){12,18}(?!\d)/', $reference, $matches);
        foreach ($matches[0] as $candidate) {
            $sum = 0;
            foreach (array_reverse(str_split((string) preg_replace('/\D/', '', $candidate))) as $index => $digit) {
                $value = (int) $digit * ($index % 2 === 0 ? 1 : 2);
                $sum += $value > 9 ? $value - 9 : $value;
            }
            if ($sum % 10 === 0) {
                return true;
            }
        }

        return false;
    }
}
