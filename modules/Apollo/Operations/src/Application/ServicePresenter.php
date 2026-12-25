<?php

declare(strict_types=1);

namespace Apollo\Operations\Application;

use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Operations\Domain\AttentionEvaluator;
use Apollo\Operations\Domain\OperationClock;
use Apollo\Operations\Domain\OperationServiceProjection;
use Apollo\Operations\Domain\OperationText;
use Apollo\Operations\Domain\RegularizationState;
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
    public const UNLABELLED = ['code' => null, 'origin_name' => null, 'destination_name' => null, 'excursion_name' => null, 'shift_name' => null];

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
     * What identifies each service without saying who travels, by service id and with a fixed number of queries. The
     * names are those of the projection, also for places and excursions that are no longer active.
     *
     * @param  list<array<string, mixed>>  $bundles
     * @return array<string, array{code: ?string, origin_name: ?string, destination_name: ?string, excursion_name: ?string, shift_name: ?string}>
     */
    public function labels(string $operator, array $bundles): array
    {
        $details = [];
        foreach ($this->withDetails($operator, null, $bundles) as $item) {
            $details[$item['service']['id']] = $item['detail'];
        }
        $declared = array_filter($details, static fn (array $detail): bool => isset($detail['origin_id']) && $detail['code'] === null);
        $places = $declared === [] ? [] : $this->catalog->placeNames($operator, array_values(array_unique([
            ...array_column($declared, 'origin_id'), ...array_column($declared, 'destination_id'),
        ])));

        return array_map(static fn (array $detail): array => [
            'code'             => $detail['code'],
            'origin_name'      => $detail['origin_name'] ?? $places[$detail['origin_id'] ?? ''] ?? null,
            'destination_name' => $detail['destination_name'] ?? $places[$detail['destination_id'] ?? ''] ?? null,
            'excursion_name'   => $detail['excursion_name'] ?? null,
            'shift_name'       => $detail['shift_name'] ?? null,
        ], $details);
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
        $asOf = $this->clock->now();
        $items = $this->withAttention($operator, $this->withDetails($operator, $branchId, [$bundle]), $asOf);

        return $this->project($operator, $items, $asOf)[0] ?? throw new OperationNotFound;
    }

    /**
     * Adds the attention flags of each service at one instant. A withdrawn service has none.
     *
     * @param  list<array<string, mixed>>  $items
     * @return list<array<string, mixed>>
     */
    public function withAttention(string $operator, array $items, DateTimeImmutable $asOf): array
    {
        $conflicts = $this->fleet->conflicts($operator, $items);

        return array_map(static fn (array $item): array => [
            ...$item,
            'attention' => $item['mission']['closed'] ? [] : AttentionEvaluator::derive(
                $item['mission'],
                new DateTimeImmutable((string) $item['detail']['sort_instant']),
                $asOf,
                isset($conflicts[$item['mission']['id']]),
                in_array($item['service']['regularization']['status'] ?? null, RegularizationState::UNRESOLVED, true),
            ),
        ], $items);
    }

    /**
     * Everyone who performs any of these services and can be chosen by id, with the name frozen in the latest one.
     *
     * @param  list<array<string, mixed>>  $items
     * @return list<array{kind: 'driver'|'supplier'|'vehicle', id: string, name: ?string}>
     */
    public function assignees(string $operator, array $items): array
    {
        $names = ['driver' => [], 'supplier' => [], 'vehicle' => []];
        foreach ($items as ['mission' => $mission]) {
            if ($mission['driver_id'] !== null) {
                $names['driver'][$mission['driver_id']] = $mission['driver_name'];
                $names['vehicle'][$mission['vehicle_id']] = $mission['vehicle_label'];
            } elseif ($mission['supplier_id'] !== null) {
                $names['supplier'][$mission['supplier_id']] = null;
            }
        }
        $names['supplier'] = [...$names['supplier'], ...$this->suppliers->supplierNames($operator, array_keys($names['supplier']))];

        $assignees = [];
        foreach ($names as $kind => $byId) {
            foreach ($byId as $id => $name) {
                $assignees[] = ['kind' => $kind, 'id' => (string) $id, 'name' => $name];
            }
        }
        usort($assignees, static fn (array $a, array $b): int => [$a['kind'], $a['name'] ?? '', $a['id']] <=> [$b['kind'], $b['name'] ?? '', $b['id']]);

        return $assignees;
    }

    /**
     * @param  list<array<string, mixed>>  $items  With their detail and their attention.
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

        return array_map(static fn (array $item): array => OperationServiceProjection::project(
            $item['detail'],
            $item['service'],
            $item['mission'],
            $item['stops'],
            $supplierNames,
            $asOf,
            $item['attention'],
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
