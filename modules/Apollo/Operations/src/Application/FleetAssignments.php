<?php

declare(strict_types=1);

namespace Apollo\Operations\Application;

use Apollo\Operations\Domain\FleetKind;
use Apollo\Operations\Domain\OperationText;
use Apollo\Operations\Domain\ResourceEligibility;
use Apollo\Operations\Domain\UnplannedServiceProjection;
use Apollo\Reservations\Contracts\OperationalRouteDirectory;
use DateTimeImmutable;
use InvalidArgumentException;

/**
 * Applies the own-fleet rules to missions. Drivers and vehicles belong to the whole operator, so overlaps are
 * searched in every branch while only the outcome, never the other service, reaches the caller.
 */
final readonly class FleetAssignments
{
    public function __construct(
        private FleetStore $fleet,
        private OperationStore $missions,
        private OperationalRouteDirectory $routes,
    ) {}

    /**
     * Holds both resources until the transaction ends, always the driver first, so that concurrent assignments
     * of either one are evaluated one after the other.
     *
     * @return array{driver: array<string, mixed>, vehicle: array<string, mixed>}
     */
    public function lock(string $operator, string $driverId, string $vehicleId): array
    {
        $driver = $this->fleet->lock($operator, FleetKind::Driver, $driverId);
        $vehicle = $this->fleet->lock($operator, FleetKind::Vehicle, $vehicleId);
        if ($driver === null || $vehicle === null) {
            throw new InvalidArgumentException('Unknown driver or vehicle.');
        }

        return ['driver' => $driver, 'vehicle' => $vehicle];
    }

    /**
     * An overlap needs both an explicit acceptance and a reason: a reason alone may have been given for something else.
     *
     * @param  array{driver: array<string, mixed>, vehicle: array<string, mixed>}  $resources
     * @param  array<string, mixed>  $route
     * @return bool Whether an overlap existed and was accepted.
     */
    public function ensureAssignable(string $operator, string $missionId, array $resources, array $route, ?string $reason, bool $acceptOverlap): bool
    {
        $serviceAt = new DateTimeImmutable((string) $route['sort_instant']);
        $nearby = $this->nearby($operator, [$serviceAt]);
        $results = [
            $this->evaluate(FleetKind::Driver, $resources['driver'], $missionId, $route, $nearby),
            $this->evaluate(FleetKind::Vehicle, $resources['vehicle'], $missionId, $route, $nearby),
        ];
        foreach ($results as $result) {
            if ($result['eligibility'] === 'blocked') {
                throw new OperationConflict($result['reasons'][0]);
            }
        }
        $overlaps = in_array('reason_required', array_column($results, 'eligibility'), true);
        if ($overlaps && (! $acceptOverlap || $reason === null)) {
            throw new OperationConflict(ResourceEligibility::OVERLAP);
        }

        return $overlaps;
    }

    /**
     * @param  array<string, mixed>  $route
     * @return array{drivers: list<array<string, mixed>>, vehicles: list<array<string, mixed>>}
     */
    public function options(string $operator, string $missionId, array $route): array
    {
        $nearby = $this->nearby($operator, [new DateTimeImmutable((string) $route['sort_instant'])]);

        return [
            'drivers' => array_map(fn (array $driver): array => [
                'id'        => $driver['id'],
                'name'      => $driver['name'],
                'languages' => $driver['languages'],
                ...$this->evaluate(FleetKind::Driver, $driver, $missionId, $route, $nearby),
            ], $this->fleet->all($operator, FleetKind::Driver)),
            'vehicles' => array_map(fn (array $vehicle): array => [
                'id'                 => $vehicle['id'],
                'name'               => $vehicle['name'],
                'plate'              => $vehicle['plate'],
                'vehicle_type'       => $vehicle['vehicle_type'],
                'passenger_capacity' => $vehicle['passenger_capacity'],
                'luggage_capacity'   => $vehicle['luggage_capacity'],
                ...$this->evaluate(FleetKind::Vehicle, $vehicle, $missionId, $route, $nearby),
            ], $this->fleet->all($operator, FleetKind::Vehicle)),
        ];
    }

    /**
     * Pending missions whose assigned driver or vehicle no longer passes the rules. An overlap counts only while
     * the reservation change is unreviewed: assigning or reviewing already demanded its explicit acceptance.
     *
     * @param  list<array{mission: array<string, mixed>, detail: array<string, mixed>}>  $services
     * @return array<string, true>
     */
    public function conflicts(string $operator, array $services): array
    {
        $assigned = array_values(array_filter($services, static fn (array $service): bool => ($service['mission']['driver_id'] ?? null) !== null
            && $service['mission']['execution_status'] === 'pending' && ! ($service['mission']['closed'] ?? false)));
        if ($assigned === []) {
            return [];
        }
        $missions = array_column($assigned, 'mission');
        $drivers = array_column($this->fleet->all($operator, FleetKind::Driver, array_column($missions, 'driver_id')), null, 'id');
        $vehicles = array_column($this->fleet->all($operator, FleetKind::Vehicle, array_column($missions, 'vehicle_id')), null, 'id');
        $changed = array_filter($assigned, static fn (array $service): bool => $service['mission']['route_changed']);
        $nearby = $this->nearby($operator, array_values(array_map(
            static fn (array $service): DateTimeImmutable => new DateTimeImmutable((string) $service['detail']['sort_instant']), $changed)));

        $conflicts = [];
        foreach ($assigned as ['mission' => $mission, 'detail' => $route]) {
            $others = $mission['route_changed'] ? $nearby : [];
            foreach ([
                $this->evaluate(FleetKind::Driver, $drivers[$mission['driver_id']], $mission['id'], $route, $others),
                $this->evaluate(FleetKind::Vehicle, $vehicles[$mission['vehicle_id']], $mission['id'], $route, $others),
            ] as $result) {
                if ($result['eligibility'] !== 'eligible') {
                    $conflicts[$mission['id']] = true;
                }
            }
        }

        return $conflicts;
    }

    /**
     * @param  array<string, mixed>  $resource
     * @param  array<string, mixed>  $route
     * @param  list<array{mission_id: string, drivers: string, vehicles: string, at: DateTimeImmutable}>  $nearby
     * @return array{eligibility: 'eligible'|'reason_required'|'blocked', reasons: list<string>, warnings: list<string>}
     */
    private function evaluate(FleetKind $kind, array $resource, string $missionId, array $route, array $nearby): array
    {
        $serviceAt = new DateTimeImmutable((string) $route['sort_instant']);
        $others = [];
        foreach ($nearby as $other) {
            if ($other['mission_id'] !== $missionId && $other[$kind->value] === $resource['id']) {
                $others[] = $other['at'];
            }
        }

        return $kind === FleetKind::Driver
            ? ResourceEligibility::driver($resource, $serviceAt, $others)
            : ResourceEligibility::vehicle($resource, $route['adults'] + $route['children'] + $route['infants'], $serviceAt, $others);
    }

    /**
     * Open missions with own fleet on the business dates that an overlap with these instants can reach.
     *
     * @param  list<DateTimeImmutable>  $instants
     * @return list<array{mission_id: string, drivers: string, vehicles: string, at: DateTimeImmutable}>
     */
    private function nearby(string $operator, array $instants): array
    {
        $dates = [];
        foreach ($instants as $instant) {
            foreach (['-', '+'] as $direction) {
                $edge = $instant->modify($direction.ResourceEligibility::OVERLAP_MINUTES.' minutes');
                $dates[substr(OperationText::formatBusinessInstant($edge), 0, 10)] = true;
            }
        }
        $routes = [];
        foreach (array_keys($dates) as $date) {
            $routes += $this->routes->byBusinessDate($operator, null, $date);
        }

        $services = [];
        foreach ($this->missions->byRouteIds($operator, null, array_keys($routes), []) as $routeId => $bundle) {
            $services[] = [...$bundle, 'detail' => $routes[$routeId]];
        }
        foreach ($this->missions->unlinkedOn($operator, null, array_keys($dates), []) as $bundle) {
            $services[] = [...$bundle, 'detail' => UnplannedServiceProjection::detail($bundle['service']['unplanned'])];
        }

        $nearby = [];
        foreach ($services as ['service' => $service, 'mission' => $mission, 'detail' => $detail]) {
            if ($mission['driver_id'] !== null && in_array($mission['execution_status'], ['pending', 'in_progress'], true)) {
                $nearby[] = [
                    'mission_id' => $mission['id'],
                    'drivers'    => $mission['driver_id'],
                    'vehicles'   => $mission['vehicle_id'],
                    'at'         => UnplannedServiceProjection::operationalInstant($service, $mission['execution_status'], $detail),
                ];
            }
        }

        return $nearby;
    }
}
