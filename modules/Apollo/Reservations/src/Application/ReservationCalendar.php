<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Reservations\Contracts\OperationalStatusDirectory;
use Apollo\Reservations\Domain\CalendarRange;

final readonly class ReservationCalendar
{
    private const READ = ['reservations.view'];

    private const NO_MISSION = ['mission' => 'none', 'planning_status' => null, 'execution_status' => null];

    public function __construct(
        private OperatorAccess $access,
        private ReservationCalendarStore $store,
        private CatalogDirectory $catalog,
        private OperationalStatusDirectory $operations,
    ) {}

    /** @return array{data: list<array{date: string, transfers: int, excursions: int, suspended: int}>} */
    public function summary(CalendarRange $range): array
    {
        $actor = $this->access->authorizeAny(self::READ);
        $counts = $this->store->summary($actor->operatorId, $actor->branchId, $range);

        return ['data' => array_map(static fn (string $date): array => [
            'date' => $date,
            ...($counts[$date] ?? ['transfers' => 0, 'excursions' => 0, 'suspended' => 0]),
        ], $range->dates)];
    }

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function day(string $date, bool $includeCancelled, int $page): array
    {
        $actor = $this->access->authorizeAny(self::READ);
        $result = $this->store->day($actor->operatorId, $actor->branchId, $date, $includeCancelled, $page);

        $transfers = array_filter($result['data'], static fn (array $service): bool => $service['type'] === 'transfer');
        $excursions = array_filter($result['data'], static fn (array $service): bool => $service['type'] === 'excursion');
        $placeNames = $this->catalog->placeNames($actor->operatorId, array_values(array_unique([
            ...array_column($transfers, 'origin_id'), ...array_column($transfers, 'destination_id'),
        ])));
        $routeStatuses = $this->operations->byRouteIds($actor->operatorId, array_column($transfers, 'route_id'));
        $excursionStatuses = $this->operations->byExcursionReservationIds($actor->operatorId, array_column($excursions, 'reservation_id'));

        $result['data'] = array_map(static function (array $service) use ($placeNames, $routeStatuses, $excursionStatuses): array {
            if ($service['type'] === 'transfer') {
                $service['origin_name'] = $placeNames[$service['origin_id']] ?? null;
                $service['destination_name'] = $placeNames[$service['destination_id']] ?? null;
                unset($service['origin_id'], $service['destination_id']);

                return [...$service, 'operational' => $routeStatuses[$service['route_id']] ?? self::NO_MISSION];
            }

            return [...$service, 'operational' => $excursionStatuses[$service['reservation_id']] ?? self::NO_MISSION];
        }, $result['data']);

        return $result;
    }
}
