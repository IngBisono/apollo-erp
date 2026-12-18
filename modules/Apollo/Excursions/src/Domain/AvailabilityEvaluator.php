<?php

declare(strict_types=1);

namespace Apollo\Excursions\Domain;

use DateTimeImmutable;
use DateTimeZone;
use InvalidArgumentException;

final class AvailabilityEvaluator
{
    public const REASONS = [
        'inactive',
        'weekday',
        'out_of_season',
        'closed_date',
        'children_not_allowed',
        'infants_not_allowed',
        'below_minimum',
        'above_maximum',
        'no_active_shift',
    ];

    /**
     * Evaluates full excursion availability and all blocking reasons on `$date` (America/Santo_Domingo date).
     *
     * @param  array{
     *     id: string,
     *     active: bool,
     *     children_allowed: bool,
     *     infants_allowed: bool,
     *     min_passengers: ?int,
     *     max_passengers: ?int,
     *     weekdays: list<int>,
     *     seasons: list<array{starts_on: string, ends_on: ?string}>,
     *     closed_dates: list<string>,
     *     shifts: list<array{id: string, name: string, departure_time: string, active: bool}>
     * }  $excursion
     * @return array{
     *     excursion_id: string,
     *     date: string,
     *     available: bool,
     *     reasons: list<string>,
     *     shifts: list<array{id: string, name: string, departure_time: string}>
     * }
     */
    public static function evaluate(array $excursion, string $date, int $adults, int $children, int $infants): array
    {
        if (! ExcursionText::isDate($date) || $adults < 0 || $children < 0 || $infants < 0
            || $adults > 999 || $children > 999 || $infants > 999 || ($adults + $children + $infants) < 1) {
            throw new InvalidArgumentException('Invalid excursion availability parameters.');
        }

        $reasons = [];
        if (! $excursion['active']) {
            $reasons[] = 'inactive';
        }

        $calendarDate = new DateTimeImmutable($date, new DateTimeZone(ExcursionText::BUSINESS_TIMEZONE));
        $isoWeekday = (int) $calendarDate->format('N');
        if (! in_array($isoWeekday, $excursion['weekdays'], true)) {
            $reasons[] = 'weekday';
        }

        if ($excursion['seasons'] !== [] && ! self::inSeason($excursion['seasons'], $date)) {
            $reasons[] = 'out_of_season';
        }

        if (in_array($date, $excursion['closed_dates'], true)) {
            $reasons[] = 'closed_date';
        }

        if (! $excursion['children_allowed'] && $children > 0) {
            $reasons[] = 'children_not_allowed';
        }

        if (! $excursion['infants_allowed'] && $infants > 0) {
            $reasons[] = 'infants_not_allowed';
        }

        $totalPassengers = $adults + $children + $infants;
        if ($excursion['min_passengers'] !== null && $totalPassengers < $excursion['min_passengers']) {
            $reasons[] = 'below_minimum';
        }

        if ($excursion['max_passengers'] !== null && $totalPassengers > $excursion['max_passengers']) {
            $reasons[] = 'above_maximum';
        }

        $activeShifts = [];
        foreach ($excursion['shifts'] as $shift) {
            if ($shift['active']) {
                $activeShifts[] = [
                    'id'             => $shift['id'],
                    'name'           => $shift['name'],
                    'departure_time' => $shift['departure_time'],
                ];
            }
        }
        if ($activeShifts === []) {
            $reasons[] = 'no_active_shift';
        }

        return [
            'excursion_id' => $excursion['id'],
            'date'         => $date,
            'available'    => $reasons === [],
            'reasons'      => $reasons,
            'shifts'       => $activeShifts,
        ];
    }

    /** @param list<array{starts_on: string, ends_on: ?string}> $seasons */
    private static function inSeason(array $seasons, string $date): bool
    {
        foreach ($seasons as $season) {
            if ($date >= $season['starts_on'] && ($season['ends_on'] === null || $date < $season['ends_on'])) {
                return true;
            }
        }

        return false;
    }
}
