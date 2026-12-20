<?php

declare(strict_types=1);

namespace Apollo\Excursions\Domain;

use InvalidArgumentException;

final readonly class ExcursionInput
{
    public string $name;

    public ?string $description;

    /** @var list<int> */
    public array $weekdays;

    /** @var list<array{starts_on: string, ends_on: ?string}> */
    public array $seasons;

    /** @var list<string> */
    public array $closedDates;

    /** @var list<array{id: ?string, name: string, departure_time: string, active: bool}> */
    public array $shifts;

    /** @var list<string> */
    public array $supplierIds;

    /**
     * @param  list<int>  $weekdays
     * @param  list<array{starts_on: string, ends_on: ?string}>  $seasons
     * @param  list<string>  $closedDates
     * @param  list<array{id?: ?string, name: string, departure_time: string, active: bool}>  $shifts
     * @param  list<string>  $supplierIds
     */
    public function __construct(
        string $name,
        ?string $description,
        public bool $active,
        public ?int $durationMinutes,
        public bool $transportIncluded,
        public bool $childrenAllowed,
        public bool $infantsAllowed,
        public ?int $minPassengers,
        public ?int $maxPassengers,
        array $weekdays,
        array $seasons,
        array $closedDates,
        array $shifts,
        array $supplierIds,
    ) {
        $this->name = ExcursionText::normalizeVisibleLine($name, 160);
        $this->description = ExcursionText::normalizeOptionalMultiline($description, 2000);

        if ($durationMinutes !== null && ($durationMinutes < 1 || $durationMinutes > 10080)) {
            throw new InvalidArgumentException('Duration minutes must be between 1 and 10080.');
        }
        if ($minPassengers !== null && ($minPassengers < 1 || $minPassengers > 999)) {
            throw new InvalidArgumentException('Minimum passengers must be between 1 and 999.');
        }
        if ($maxPassengers !== null && ($maxPassengers < 1 || $maxPassengers > 999)) {
            throw new InvalidArgumentException('Maximum passengers must be between 1 and 999.');
        }
        if ($minPassengers !== null && $maxPassengers !== null && $minPassengers > $maxPassengers) {
            throw new InvalidArgumentException('Minimum passengers cannot exceed maximum passengers.');
        }

        if ($weekdays === [] || count($weekdays) > 7 || count(array_unique($weekdays)) !== count($weekdays)) {
            throw new InvalidArgumentException('Weekdays must contain 1 to 7 unique ISO days.');
        }
        foreach ($weekdays as $day) {
            if ($day < 1 || $day > 7) {
                throw new InvalidArgumentException('Invalid ISO weekday.');
            }
        }
        sort($weekdays);
        $this->weekdays = $weekdays;

        if (count($seasons) > 50) {
            throw new InvalidArgumentException('Too many seasons.');
        }
        $normalizedSeasons = [];
        foreach ($seasons as $season) {
            $startsOn = $season['starts_on'];
            $endsOn = $season['ends_on'];
            if (! ExcursionText::isDate($startsOn) || ($endsOn !== null && (! ExcursionText::isDate($endsOn) || $endsOn <= $startsOn))) {
                throw new InvalidArgumentException('Invalid season date range.');
            }
            $normalizedSeasons[] = ['starts_on' => $startsOn, 'ends_on' => $endsOn];
        }
        usort($normalizedSeasons, static fn (array $a, array $b): int => $a['starts_on'] <=> $b['starts_on']
            ?: (($a['ends_on'] ?? '9999-12-31') <=> ($b['ends_on'] ?? '9999-12-31')));
        for ($i = 1, $count = count($normalizedSeasons); $i < $count; $i++) {
            $prevEnd = $normalizedSeasons[$i - 1]['ends_on'];
            if ($prevEnd === null || $normalizedSeasons[$i]['starts_on'] < $prevEnd) {
                throw new InvalidArgumentException('Seasons cannot overlap.');
            }
        }
        $this->seasons = $normalizedSeasons;

        if (count($closedDates) > 366 || count(array_unique($closedDates)) !== count($closedDates)) {
            throw new InvalidArgumentException('Closed dates must contain at most 366 unique valid dates.');
        }
        foreach ($closedDates as $date) {
            if (! ExcursionText::isDate($date)) {
                throw new InvalidArgumentException('Invalid closed date.');
            }
        }
        sort($closedDates);
        $this->closedDates = $closedDates;

        if ($shifts === [] || count($shifts) > 20) {
            throw new InvalidArgumentException('Excursion requires 1 to 20 shifts.');
        }
        $normalizedShifts = [];
        $seenShiftIds = [];
        $hasActiveShift = false;
        foreach ($shifts as $shift) {
            $shiftId = $shift['id'] ?? null;
            if ($shiftId !== null) {
                if (! ExcursionText::isId($shiftId) || isset($seenShiftIds[$shiftId])) {
                    throw new InvalidArgumentException('Invalid or duplicate shift identifier.');
                }
                $seenShiftIds[$shiftId] = true;
            }
            if (! ExcursionText::isTime($shift['departure_time'])) {
                throw new InvalidArgumentException('Invalid shift departure time.');
            }
            if ($shift['active']) {
                $hasActiveShift = true;
            }
            $normalizedShifts[] = [
                'id'             => $shiftId,
                'name'           => ExcursionText::normalizeVisibleLine($shift['name'], 80),
                'departure_time' => $shift['departure_time'],
                'active'         => $shift['active'],
            ];
        }
        if ($active && ! $hasActiveShift) {
            throw new InvalidArgumentException('An active excursion requires at least one active shift.');
        }
        $this->shifts = $normalizedShifts;

        if (count($supplierIds) > 20 || count(array_unique($supplierIds)) !== count($supplierIds)) {
            throw new InvalidArgumentException('Supplier list must contain at most 20 unique IDs.');
        }
        foreach ($supplierIds as $supplierId) {
            if (! ExcursionText::isId($supplierId)) {
                throw new InvalidArgumentException('Invalid supplier identifier.');
            }
        }
        $this->supplierIds = $supplierIds;
    }

    /** @return array<string, mixed> */
    public function fingerprintData(): array
    {
        return [
            'name'               => $this->name,
            'description'        => $this->description,
            'active'             => $this->active,
            'duration_minutes'   => $this->durationMinutes,
            'transport_included' => $this->transportIncluded,
            'children_allowed'   => $this->childrenAllowed,
            'infants_allowed'    => $this->infantsAllowed,
            'min_passengers'     => $this->minPassengers,
            'max_passengers'     => $this->maxPassengers,
            'weekdays'           => $this->weekdays,
            'seasons'            => $this->seasons,
            'closed_dates'       => $this->closedDates,
            'shifts'             => $this->shifts,
            'supplier_ids'       => $this->supplierIds,
        ];
    }
}
