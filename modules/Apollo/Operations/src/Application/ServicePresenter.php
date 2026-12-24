<?php

declare(strict_types=1);

namespace Apollo\Operations\Application;

use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Operations\Domain\OperationClock;
use Apollo\Operations\Domain\OperationServiceProjection;
use Apollo\Operations\Domain\OperationText;
use Apollo\Operations\Domain\UnplannedServiceProjection;
use Apollo\Parties\Contracts\SupplierDirectory;
use Apollo\Reservations\Contracts\OperationalRouteDirectory;
use DateTimeImmutable;
use DateTimeZone;

/**
 * Completes stored services with their operational detail and projects them. A service takes its detail from its
 * reservation; an unplanned one without a reservation yet takes it from what was declared.
 */
final readonly class ServicePresenter
{
    public function __construct(
        private OperationalRouteDirectory $routes,
        private CatalogDirectory $catalog,
        private SupplierDirectory $suppliers,
        private FleetAssignments $fleet,
        private OperationClock $clock,
    ) {}

    /**
     * Adds the detail of each service; those whose reservation cannot be read are left out.
     *
     * @param  list<array<string, mixed>>  $bundles
     * @return list<array<string, mixed>>
     */
    public function withDetails(string $operator, ?string $branchId, array $bundles): array
    {
        $services = array_column($bundles, 'service');
        $routeIds = array_values(array_filter(array_column($services, 'route_id')));
        $excursionIds = array_column(array_filter($services, static fn (array $service): bool => $service['service_type'] === 'excursion'), 'reservation_id');
        $routes = $routeIds === [] ? [] : $this->routes->byRouteIds($operator, $branchId, $routeIds);
        $excursions = $excursionIds === [] ? [] : $this->routes->excursionsByReservationIds($operator, $branchId, $excursionIds);

        $items = [];
        foreach ($bundles as $bundle) {
            $service = $bundle['service'];
            $detail = match (true) {
                $service['service_type'] === 'excursion' => $excursions[$service['reservation_id']] ?? null,
                $service['route_id'] !== null            => $routes[$service['route_id']] ?? null,
                default                                  => UnplannedServiceProjection::detail($service['unplanned']),
            };
            if ($detail !== null) {
                $items[] = [...$bundle, 'detail' => self::atWithdrawal($detail, $bundle['mission'])];
            }
        }

        return $items;
    }

    /**
     * @param  array<string, mixed>  $service
     * @return array<string, mixed>
     */
    public function detail(string $operator, ?string $branchId, array $service): array
    {
        return $this->withDetails($operator, $branchId, [['service' => $service, 'mission' => []]])[0]['detail'] ?? throw new OperationNotFound;
    }

    /**
     * @param  array<string, mixed>  $bundle
     * @return array<string, mixed>
     */
    public function one(string $operator, ?string $branchId, array $bundle): array
    {
        return $this->project($operator, $this->withDetails($operator, $branchId, [$bundle]), $this->clock->now())[0] ?? throw new OperationNotFound;
    }

    /**
     * @param  list<array<string, mixed>>  $items
     * @return list<array<string, mixed>>
     */
    public function project(string $operator, array $items, DateTimeImmutable $asOf): array
    {
        $supplierIds = [];
        $placeIds = [];
        foreach ($items as $item) {
            if ($item['mission']['supplier_id'] !== null) {
                $supplierIds[$item['mission']['supplier_id']] = true;
            }
            foreach (['origin_id', 'destination_id'] as $place) {
                if ($item['service']['unplanned'] !== null) {
                    $placeIds[$item['service']['unplanned'][$place]] = true;
                }
            }
        }
        $supplierNames = $this->suppliers->supplierNames($operator, array_keys($supplierIds));
        $placeNames = $placeIds === [] ? [] : $this->catalog->placeNames($operator, array_keys($placeIds));
        $conflicts = $this->fleet->conflicts($operator, $items);

        return array_map(static fn (array $item): array => OperationServiceProjection::project(
            $item['detail'],
            $item['service'],
            $item['mission'],
            $item['stops'],
            $supplierNames,
            $asOf,
            isset($conflicts[$item['mission']['id']]),
            $placeNames,
        ), $items);
    }

    /**
     * Keeps a withdrawn service on the schedule Operations knew, even if the suspended reservation is edited later.
     *
     * @param  array<string, mixed>  $route
     * @param  array<string, mixed>  $mission
     * @return array<string, mixed>
     */
    private static function atWithdrawal(array $route, array $mission): array
    {
        if (($mission['closed_scheduled_at'] ?? null) === null) {
            return $route;
        }
        $scheduledAt = new DateTimeImmutable($mission['closed_scheduled_at']);
        $formatted = OperationText::formatBusinessInstant($scheduledAt);

        return [
            ...$route,
            'scheduled_at'  => $formatted,
            'sort_instant'  => $scheduledAt->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.u\Z'),
            'business_date' => substr($formatted, 0, 10),
        ];
    }
}
