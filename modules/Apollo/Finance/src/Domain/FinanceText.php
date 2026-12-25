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
}
