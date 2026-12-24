<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

use DateTimeImmutable;
use DateTimeZone;
use InvalidArgumentException;

final class OperationText
{
    public const UUID = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';

    public const BUSINESS_TIMEZONE = 'America/Santo_Domingo';

    public const SINGLE_LINE_CTRL = '/[\x{0000}-\x{001f}\x{007f}-\x{009f}]/u';

    public const MULTILINE_CTRL = '/[\x{0000}-\x{0008}\x{000b}\x{000c}\x{000e}-\x{001f}\x{007f}-\x{009f}]/u';

    public static function isId(string $value): bool
    {
        return preg_match('/^'.self::UUID.'$/D', $value) === 1;
    }

    public static function isDate(string $value): bool
    {
        if (preg_match('/^(?!0000)[0-9]{4}-[0-9]{2}-[0-9]{2}$/D', $value) !== 1) {
            return false;
        }
        $date = DateTimeImmutable::createFromFormat('!Y-m-d', $value, new DateTimeZone('UTC'));

        return $date !== false && $date->format('Y-m-d') === $value;
    }

    public static function isVisibleLine(string $value, int $maxLength): bool
    {
        return $value !== '' && mb_strlen($value) <= $maxLength
            && preg_match('/[^\s\p{Z}\p{M}]/u', $value) === 1
            && preg_match(self::SINGLE_LINE_CTRL, $value) !== 1;
    }

    public static function normalizeVisibleLine(?string $value, int $maxLength): ?string
    {
        if ($value === null) {
            return null;
        }
        if (preg_match(self::SINGLE_LINE_CTRL, $value) === 1) {
            throw new InvalidArgumentException('Control characters are forbidden in visible line.');
        }
        $trimmed = trim(preg_replace('/[ \p{Z}]+/u', ' ', $value) ?? $value);
        if (! self::isVisibleLine($trimmed, $maxLength)) {
            throw new InvalidArgumentException('Invalid visible text value.');
        }

        return $trimmed;
    }

    public static function normalizeOptionalReason(?string $value, int $maxLength = 500): ?string
    {
        if ($value === null) {
            return null;
        }
        $normalized = trim($value);
        if ($normalized === '' || mb_strlen($normalized) > $maxLength
            || preg_match('/[^\s\p{Z}\p{M}]/u', $normalized) !== 1
            || preg_match(self::MULTILINE_CTRL, $normalized) === 1) {
            throw new InvalidArgumentException('Invalid operation reason.');
        }

        return $normalized;
    }

    public static function formatBusinessInstant(DateTimeImmutable $instant): string
    {
        return $instant->setTimezone(new DateTimeZone(self::BUSINESS_TIMEZONE))->format('Y-m-d\TH:i:sP');
    }

    public static function parseInstant(string $value): DateTimeImmutable
    {
        if (preg_match('/^([0-9]{4}-[0-9]{2}-[0-9]{2})[Tt]([0-9]{2}:[0-9]{2}:[0-9]{2})(?:\.[0-9]{1,9})?([Zz]|[+-][0-9]{2}:[0-9]{2})$/D', $value, $matches) !== 1) {
            throw new InvalidArgumentException('Invalid RFC 3339 instant.');
        }
        if (! self::isDate($matches[1])) {
            throw new InvalidArgumentException('Invalid calendar date in instant.');
        }
        $utc = new DateTimeZone('UTC');
        $plain = DateTimeImmutable::createFromFormat('!Y-m-d\TH:i:s', $matches[1].'T'.$matches[2], $utc);
        if ($plain === false || $plain->format('Y-m-d\TH:i:s') !== $matches[1].'T'.$matches[2]) {
            throw new InvalidArgumentException('Invalid time in instant.');
        }
        if ($matches[3] !== 'Z' && $matches[3] !== 'z') {
            [$hours, $minutes] = array_map('intval', explode(':', substr($matches[3], 1)));
            if ($hours > 23 || $minutes > 59) {
                throw new InvalidArgumentException('Invalid offset in instant.');
            }
        }

        return new DateTimeImmutable($value);
    }
}
