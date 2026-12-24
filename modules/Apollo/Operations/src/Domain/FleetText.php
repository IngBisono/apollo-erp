<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

use DateTimeImmutable;
use DateTimeZone;
use InvalidArgumentException;

final class FleetText
{
    public const MAX_PERIODS = 100;

    public const MAX_REASON_LENGTH = 160;

    /**
     * Periods are half-open: a service exactly at `ends_at` is available.
     *
     * @param  list<array{starts_at: string, ends_at: string, reason: string}>  $periods
     * @return list<array{starts_at: string, ends_at: string, reason: string}>
     */
    public static function normalizePeriods(array $periods): array
    {
        if (count($periods) > self::MAX_PERIODS) {
            throw new InvalidArgumentException('Too many unavailability periods.');
        }
        $normalized = [];
        foreach ($periods as $period) {
            $starts = self::businessInstant($period['starts_at']);
            $ends = self::businessInstant($period['ends_at']);
            if ($ends <= $starts) {
                throw new InvalidArgumentException('An unavailability period must end after it starts.');
            }
            $normalized[] = [
                'starts_at' => OperationText::formatBusinessInstant($starts),
                'ends_at'   => OperationText::formatBusinessInstant($ends),
                'reason'    => (string) OperationText::normalizeVisibleLine($period['reason'], self::MAX_REASON_LENGTH),
            ];
        }
        // Every bound has the same fixed offset, so comparing text compares instants.
        usort($normalized, static fn (array $a, array $b): int => $a <=> $b);

        return $normalized;
    }

    private static function businessInstant(string $value): DateTimeImmutable
    {
        $instant = OperationText::parseInstant($value)->setTimezone(new DateTimeZone(OperationText::BUSINESS_TIMEZONE));
        $year = (int) $instant->format('Y');
        if ($year < 2000 || $year > 2099) {
            throw new InvalidArgumentException('Unavailability must stay within the supported calendar.');
        }

        return $instant->setTime((int) $instant->format('H'), (int) $instant->format('i'), (int) $instant->format('s'));
    }
}
