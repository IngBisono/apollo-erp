<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use Apollo\Reservations\Domain\CalendarRange;

interface ReservationCalendarStore
{
    /** @return array<string, array{transfers: int, excursions: int, suspended: int}> Keyed by business date; empty dates are absent. */
    public function summary(string $operator, ?string $branchId, CalendarRange $range): array;

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function day(string $operator, ?string $branchId, string $date, bool $includeCancelled, int $page): array;
}
