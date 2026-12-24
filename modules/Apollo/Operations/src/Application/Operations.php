<?php

declare(strict_types=1);

namespace Apollo\Operations\Application;

use Apollo\Excursions\Contracts\ExcursionDirectory;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Operations\Domain\AssignmentInput;
use Apollo\Operations\Domain\MissionState;
use Apollo\Operations\Domain\NoShowInput;
use Apollo\Operations\Domain\OperationClock;
use Apollo\Operations\Domain\OperationServiceProjection;
use Apollo\Operations\Domain\OperationStateConflict;
use Apollo\Operations\Domain\OperationText;
use Apollo\Operations\Domain\ResourceEligibility;
use Apollo\Parties\Contracts\SupplierDirectory;
use Apollo\Reservations\Contracts\OperationalRouteDirectory;
use DateTimeImmutable;
use DateTimeZone;
use InvalidArgumentException;

final readonly class Operations
{
    public const PAGE_SIZE = 50;

    public const EVENTS_PAGE_SIZE = 25;

    public const MAX_PAGE = 1000;

    private const VIEW = ['operations.view'];

    private const DISPATCH = ['operations.dispatch'];

    private const TRANSITION = ['operations.transition'];

    public function __construct(
        private OperatorAccess $access,
        private ActorNames $actors,
        private OperationStore $store,
        private OperationalRouteDirectory $routes,
        private SupplierDirectory $suppliers,
        private ExcursionDirectory $excursions,
        private OperationClock $clock,
        private FleetAssignments $fleet,
    ) {}

    /** @return list<array{id: string, name: string}> */
    public function suppliers(string $service = 'transport', ?string $excursionId = null): array
    {
        $operator = $this->access->authorizeAny(self::DISPATCH)->operatorId;
        if ($excursionId !== null && ($service !== 'excursion' || ! OperationText::isId($excursionId))) {
            throw new InvalidArgumentException('Excursion filter requires excursion supplier service and a valid ID.');
        }

        $suppliers = $this->suppliers->suppliersForService($operator, $service);
        if ($excursionId === null) {
            return $suppliers;
        }

        $allowed = $this->excursions->supplierIds($operator, $excursionId) ?? throw new OperationNotFound;
        $allowedSet = array_flip($allowed);

        return array_values(array_filter(
            $suppliers,
            static fn (array $supplier): bool => isset($allowedSet[$supplier['id']]),
        ));
    }

    /**
     * Every driver and vehicle with its eligibility for a mission that still admits an own-fleet assignment.
     *
     * @return array<string, mixed>
     */
    public function resources(string $missionId): array
    {
        $actor = $this->access->authorizeAny(self::VIEW);
        $bundle = (OperationText::isId($missionId) ? $this->store->findByMissionId($actor->operatorId, $actor->branchId, $missionId) : null)
            ?? throw new OperationNotFound;
        if ($bundle['service']['service_type'] === 'excursion') {
            throw new InvalidArgumentException('Excursion services only admit supplier assignment.');
        }
        if ($bundle['mission']['closed'] || ! in_array($bundle['mission']['execution_status'], ['pending', 'in_progress'], true)) {
            throw new OperationConflict('invalid_transition');
        }
        $route = $this->loadDetail($actor->operatorId, $actor->branchId, $bundle['service']);

        return [
            'mission_id'      => $missionId,
            'revision'        => $bundle['mission']['revision'],
            'scheduled_at'    => $route['scheduled_at'],
            'passengers'      => $route['adults'] + $route['children'] + $route['infants'],
            'overlap_minutes' => ResourceEligibility::OVERLAP_MINUTES,
            ...$this->fleet->options($actor->operatorId, $missionId, $route),
        ];
    }

    /**
     * @param  array{planning_status?: string, execution_status?: string, type?: string, mode?: string, closed?: bool}  $filters
     * @return array{data: list<array<string, mixed>>, page: int, has_more: bool, as_of: string}
     */
    public function listServices(string $date, array $filters, int $page): array
    {
        $actor = $this->access->authorizeAny(self::VIEW);
        $asOf = $this->clock->now();
        $type = $filters['type'] ?? null;
        $mode = $filters['mode'] ?? null;
        $withdrawn = $filters['closed'] ?? false;
        $combined = [];

        if ($withdrawn) {
            $bundles = $this->store->withdrawnOn($actor->operatorId, $actor->branchId, $date, $filters);
            $routeIds = [];
            $excursionResIds = [];
            foreach ($bundles as $bundle) {
                if ($bundle['service']['service_type'] === 'excursion') {
                    if ($mode === null) {
                        $excursionResIds[] = $bundle['service']['reservation_id'];
                    }
                } elseif ($bundle['service']['route_id'] !== null) {
                    $routeIds[] = $bundle['service']['route_id'];
                }
            }
            $routes = $routeIds === [] ? [] : $this->routes->byRouteIds($actor->operatorId, $actor->branchId, $routeIds);
            $excursions = $excursionResIds === [] ? [] : $this->routes->excursionsByReservationIds($actor->operatorId, $actor->branchId, $excursionResIds);

            foreach ($bundles as $bundle) {
                $isExcursion = $bundle['service']['service_type'] === 'excursion';
                if ($isExcursion) {
                    if ($mode !== null) {
                        continue;
                    }
                    $detail = $excursions[$bundle['service']['reservation_id']] ?? null;
                } else {
                    $detail = $routes[$bundle['service']['route_id'] ?? ''] ?? null;
                }
                if ($detail === null) {
                    continue;
                }
                $detail = self::atWithdrawal($detail, $bundle['mission']);
                if ($detail['business_date'] !== $date || (! $isExcursion && $mode !== null && $detail['mode'] !== $mode)) {
                    continue;
                }
                $combined[] = [
                    'detail'  => $detail,
                    'service' => $bundle['service'],
                    'mission' => $bundle['mission'],
                    'stops'   => $bundle['stops'],
                ];
            }
        } else {
            if ($type !== 'excursion') {
                $routes = $this->routes->byBusinessDate($actor->operatorId, $actor->branchId, $date, $mode);
                $transferBundles = $this->store->byRouteIds($actor->operatorId, $actor->branchId, array_keys($routes), $filters);
                foreach ($transferBundles as $routeId => $bundle) {
                    if (! isset($routes[$routeId])) {
                        continue;
                    }
                    $combined[] = [
                        'detail'  => $routes[$routeId],
                        'service' => $bundle['service'],
                        'mission' => $bundle['mission'],
                        'stops'   => $bundle['stops'],
                    ];
                }
            }
            if ($type !== 'transfer' && $mode === null) {
                $excursions = $this->routes->excursionsByBusinessDate($actor->operatorId, $actor->branchId, $date);
                $excursionBundles = $this->store->byExcursionReservationIds($actor->operatorId, $actor->branchId, array_keys($excursions), $filters);
                foreach ($excursionBundles as $reservationId => $bundle) {
                    if (! isset($excursions[$reservationId])) {
                        continue;
                    }
                    $combined[] = [
                        'detail'  => $excursions[$reservationId],
                        'service' => $bundle['service'],
                        'mission' => $bundle['mission'],
                        'stops'   => $bundle['stops'],
                    ];
                }
            }
        }

        usort($combined, static fn (array $a, array $b): int => $a['detail']['sort_instant'] <=> $b['detail']['sort_instant']
            ?: $a['service']['id'] <=> $b['service']['id']);

        $offset = ($page - 1) * self::PAGE_SIZE;
        $window = array_slice($combined, $offset, self::PAGE_SIZE + 1);
        $hasMore = $page < self::MAX_PAGE && count($window) > self::PAGE_SIZE;
        $visible = array_slice($window, 0, self::PAGE_SIZE);

        $supplierIds = [];
        foreach ($visible as $item) {
            if ($item['mission']['supplier_id'] !== null) {
                $supplierIds[$item['mission']['supplier_id']] = true;
            }
        }
        $supplierNames = $this->suppliers->supplierNames($actor->operatorId, array_keys($supplierIds));

        $conflicts = $this->fleet->conflicts($actor->operatorId, $visible);

        return [
            'data'     => array_map(static fn (array $item): array => OperationServiceProjection::project(
                $item['detail'],
                $item['service'],
                $item['mission'],
                $item['stops'],
                $supplierNames,
                $asOf,
                isset($conflicts[$item['mission']['id']]),
            ), $visible),
            'page'     => $page,
            'has_more' => $hasMore,
            'as_of'    => OperationText::formatBusinessInstant($asOf),
        ];
    }

    /** @return array<string, mixed> */
    public function findService(string $serviceId): array
    {
        $actor = $this->access->authorizeAny(self::VIEW);
        if (! OperationText::isId($serviceId)) {
            throw new OperationNotFound;
        }
        $bundle = $this->store->findByServiceId($actor->operatorId, $actor->branchId, $serviceId) ?? throw new OperationNotFound;
        $detail = $this->loadDetail($actor->operatorId, $actor->branchId, $bundle['service']);

        return $this->projectSingle($actor->operatorId, $detail, $bundle['service'], $bundle['mission'], $bundle['stops']);
    }

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function events(string $serviceId, int $page): array
    {
        $actor = $this->access->authorizeAny(self::VIEW);
        if (! OperationText::isId($serviceId)) {
            throw new OperationNotFound;
        }
        $bundle = $this->store->findByServiceId($actor->operatorId, $actor->branchId, $serviceId) ?? throw new OperationNotFound;
        $result = $this->store->events($actor->operatorId, $bundle['mission']['id'], $page);
        $names = $this->actors->lookup(array_values(array_unique(array_column($result['data'], 'actor_user_id'))));

        $supplierIds = [];
        foreach ($result['data'] as $event) {
            foreach (['before', 'after'] as $side) {
                $assignment = $event[$side]['assignment'] ?? null;
                if (is_array($assignment) && ($assignment['kind'] ?? null) === 'supplier') {
                    $supplierIds[(string) $assignment['supplier_id']] = true;
                }
            }
        }
        $supplierNames = $supplierIds === []
            ? []
            : $this->suppliers->supplierNames($actor->operatorId, array_keys($supplierIds));

        $result['data'] = array_map(static fn (array $event): array => [
            ...$event,
            'before'     => OperationServiceProjection::enrichEventState($event['before'], $supplierNames),
            'after'      => OperationServiceProjection::enrichEventState($event['after'], $supplierNames),
            'actor_name' => $names[$event['actor_user_id']] ?? null,
        ], $result['data']);

        return $result;
    }

    /** @return array<string, mixed> */
    public function assign(string $missionId, string $operationId, int $expectedRevision, AssignmentInput $assignment, ?string $reason, bool $acceptOverlap = false): array
    {
        if ($acceptOverlap && $assignment->driverId === null) {
            throw new InvalidArgumentException('Only an own-fleet assignment by id can accept an overlap.');
        }
        $fingerprint = hash('sha256', json_encode([
            'action'            => 'assign',
            'mission_id'        => $missionId,
            'expected_revision' => $expectedRevision,
            'assignment'        => $assignment->toArray(),
            'reason'            => $reason,
            ...self::overlapIntent($acceptOverlap),
        ], JSON_THROW_ON_ERROR));

        return $this->mutateMission(
            self::DISPATCH,
            $missionId,
            $operationId,
            $expectedRevision,
            $fingerprint,
            function (string $operator, ?string $branchId, array $service, array $mission) use ($assignment, $reason, $acceptOverlap): array {
                if ($service['service_type'] === 'excursion') {
                    if ($assignment->kind === 'own') {
                        throw new InvalidArgumentException('Excursion services only admit supplier assignment.');
                    }
                    if (! $assignment->isClear() && $assignment->kind === 'supplier') {
                        $excursion = $this->routes->excursionsByReservationIds($operator, $branchId, [$service['reservation_id']])[$service['reservation_id']] ?? null;
                        $supplier = $this->suppliers->supplier($operator, (string) $assignment->supplierId);
                        if ($supplier === null || ! $supplier['available'] || ! in_array('excursion', $supplier['services'], true)
                            || $excursion === null || ! $this->excursions->hasSupplier($operator, $excursion['excursion_id'], (string) $assignment->supplierId)) {
                            throw new InvalidArgumentException('Selected supplier is unavailable or not authorized for this excursion.');
                        }
                    }
                } elseif (! $assignment->isClear() && $assignment->kind === 'supplier') {
                    $supplier = $this->suppliers->supplier($operator, (string) $assignment->supplierId);
                    if ($supplier === null || ! $supplier['available'] || ! in_array('transport', $supplier['services'], true)) {
                        throw new InvalidArgumentException('Selected supplier is unavailable or does not provide transport.');
                    }
                }
                if ($assignment->driverId !== null && $assignment->vehicleId !== null) {
                    $resources = $this->fleet->lock($operator, $assignment->driverId, $assignment->vehicleId);
                    $after = MissionState::applyAssignment($mission,
                        $assignment->withNames($resources['driver']['name'], $resources['vehicle']['name']), $reason);
                    $overlapAccepted = $this->fleet->ensureAssignable($operator, $mission['id'], $resources,
                        $this->loadDetail($operator, $branchId, $service), $reason, $acceptOverlap);

                    return ['assigned', $reason, [...$after, 'overlap_accepted' => $overlapAccepted]];
                }
                $after = MissionState::applyAssignment($mission, $assignment, $reason);

                return [$assignment->isClear() ? 'unassigned' : 'assigned', $reason, $after];
            },
        );
    }

    /** @return array<string, mixed> */
    public function transition(string $missionId, string $operationId, int $expectedRevision, string $targetStatus, ?string $reason): array
    {
        $fingerprint = hash('sha256', json_encode([
            'action'            => 'transition',
            'mission_id'        => $missionId,
            'expected_revision' => $expectedRevision,
            'target_status'     => $targetStatus,
            'reason'            => $reason,
        ], JSON_THROW_ON_ERROR));

        return $this->mutateMission(
            [...self::TRANSITION, ...self::DISPATCH],
            $missionId,
            $operationId,
            $expectedRevision,
            $fingerprint,
            static fn (string $operator, ?string $branchId, array $service, array $mission): array => [
                'execution_transition',
                $reason,
                MissionState::applyTransition($mission, $targetStatus, $reason),
            ],
            authorizeReplay: function (array $previous): void {
                $wasNoShow = ($previous['before']['execution_status'] ?? null) === 'no_show';
                $this->access->authorizeAny($wasNoShow ? self::DISPATCH : self::TRANSITION);
            },
            authorizeMission: function (array $mission): void {
                $this->access->authorizeAny($mission['execution_status'] === 'no_show' ? self::DISPATCH : self::TRANSITION);
            },
        );
    }

    /** @return array<string, mixed> */
    public function recordNoShow(string $missionId, string $operationId, int $expectedRevision, NoShowInput $input): array
    {
        $fingerprint = hash('sha256', json_encode([
            'action'            => 'no_show',
            'mission_id'        => $missionId,
            'expected_revision' => $expectedRevision,
            ...$input->toFingerprintPayload(),
        ], JSON_THROW_ON_ERROR));

        return $this->mutateMission(
            self::DISPATCH,
            $missionId,
            $operationId,
            $expectedRevision,
            $fingerprint,
            function (string $operator, ?string $branchId, array $service, array $mission) use ($input): array {
                $now = $this->clock->now();
                $detail = $this->loadDetail($operator, $branchId, $service);
                $input->validateAgainstService(new DateTimeImmutable((string) $detail['sort_instant']), $now);

                $evidence = $input->toEvidenceArray();
                $occurredAt = $now->setTimezone(new DateTimeZone('UTC'))->format('c');
                $missionEvidence = [
                    ...$evidence,
                    'reason'      => $input->reason,
                    'recorded_at' => OperationText::formatBusinessInstant($now),
                ];
                $after = MissionState::applyNoShow($mission, $missionEvidence);

                return ['no_show_recorded', $input->reason, $after, $evidence, $occurredAt];
            },
        );
    }

    /** @return array<string, mixed> */
    public function reviewRoute(string $missionId, string $operationId, int $expectedRevision, ?string $reason, bool $acceptOverlap = false): array
    {
        $fingerprint = hash('sha256', json_encode([
            'action'            => 'route_review',
            'mission_id'        => $missionId,
            'expected_revision' => $expectedRevision,
            'reason'            => $reason,
            ...self::overlapIntent($acceptOverlap),
        ], JSON_THROW_ON_ERROR));

        return $this->mutateMission(
            self::DISPATCH,
            $missionId,
            $operationId,
            $expectedRevision,
            $fingerprint,
            function (string $operator, ?string $branchId, array $service, array $mission) use ($reason, $acceptOverlap): array {
                $after = MissionState::applyRouteReview($mission);
                // Keeping the driver and vehicle for the new schedule is subject to the same rules as assigning them.
                if ($mission['driver_id'] !== null) {
                    $resources = $this->fleet->lock($operator, $mission['driver_id'], $mission['vehicle_id']);
                    $after['overlap_accepted'] = $this->fleet->ensureAssignable($operator, $mission['id'], $resources,
                        $this->loadDetail($operator, $branchId, $service), $reason, $acceptOverlap);
                }

                return ['route_reviewed', $reason, $after];
            },
        );
    }

    /**
     * Added to the fingerprint only when used, so operations recorded before it existed still replay.
     *
     * @return array{accept_overlap?: true}
     */
    private static function overlapIntent(bool $acceptOverlap): array
    {
        return $acceptOverlap ? ['accept_overlap' => true] : [];
    }

    /**
     * @param  non-empty-list<string>  $capabilities
     * @param  callable(string, ?string, array<string, mixed>, array<string, mixed>): (array{0: string, 1: ?string, 2: array<string, mixed>}|array{0: string, 1: ?string, 2: array<string, mixed>, 3: ?array<string, mixed>, 4: ?string})  $mutate
     * @param  (callable(array<string, mixed>): void)|null  $authorizeReplay
     * @param  (callable(array<string, mixed>): void)|null  $authorizeMission
     * @return array<string, mixed>
     */
    private function mutateMission(
        array $capabilities,
        string $missionId,
        string $operationId,
        int $expectedRevision,
        string $fingerprint,
        callable $mutate,
        ?callable $authorizeReplay = null,
        ?callable $authorizeMission = null,
    ): array {
        if (! OperationText::isId($operationId) || $expectedRevision < 1) {
            throw new InvalidArgumentException('Invalid operation identifier or expected revision.');
        }
        $actor = $this->access->authorizeAny($capabilities);
        $operator = $actor->operatorId;
        if (! OperationText::isId($missionId)) {
            throw new OperationNotFound;
        }

        $result = $this->store->atomic($operator, $operationId, function () use (
            $actor,
            $capabilities,
            $operator,
            $missionId,
            $operationId,
            $expectedRevision,
            $fingerprint,
            $mutate,
            $authorizeReplay,
            $authorizeMission,
        ): array {
            $current = $this->access->authorizeAny($capabilities);
            if ($actor != $current) {
                throw new AccessDenied;
            }

            $previous = $this->store->previous($operator, $operationId);
            if ($previous !== null) {
                if ($authorizeReplay !== null) {
                    $authorizeReplay($previous);
                }
                if ($previous['actor_user_id'] !== $current->userId
                    || $previous['actor_membership_id'] !== $current->membershipId
                    || ! hash_equals($previous['fingerprint'], $fingerprint)) {
                    throw new OperationConflict;
                }
                $bundle = $this->store->findByMissionId($operator, $current->branchId, $missionId) ?? throw new OperationNotFound;

                return [
                    'service' => $bundle['service'],
                    'mission' => self::missionFromEventSnapshot($missionId, $previous['after'], $bundle['service']['service_type'], $previous),
                    'stops'   => $bundle['stops'],
                ];
            }

            $bundle = $this->store->findByMissionId($operator, $current->branchId, $missionId) ?? throw new OperationNotFound;
            if ($authorizeMission !== null) {
                $authorizeMission($bundle['mission']);
            }
            if ($bundle['mission']['closed']) {
                throw new OperationConflict('invalid_transition');
            }
            if ($bundle['mission']['revision'] !== $expectedRevision) {
                throw new OperationConflict;
            }

            try {
                $mutation = $mutate($operator, $current->branchId, $bundle['service'], $bundle['mission']);
                $eventType = $mutation[0];
                $reason = $mutation[1];
                $afterMission = $mutation[2];
                $evidence = $mutation[3] ?? null;
                $occurredAt = $mutation[4] ?? null;
            } catch (OperationStateConflict $conflict) {
                throw new OperationConflict($conflict->errorCode);
            }

            $savedMission = $this->store->saveMissionChange(
                $current,
                $operationId,
                $fingerprint,
                $eventType,
                $reason,
                $bundle['mission'],
                $afterMission,
                $evidence,
                $occurredAt,
            );

            return [
                'service' => $bundle['service'],
                'mission' => $savedMission,
                'stops'   => $bundle['stops'],
            ];
        });

        $detail = $this->loadDetail($operator, $actor->branchId, $result['service']);

        return $this->projectSingle($operator, $detail, $result['service'], $result['mission'], $result['stops']);
    }

    /**
     * @param  array<string, mixed>  $service
     * @return array<string, mixed>
     */
    private function loadDetail(string $operator, ?string $branchId, array $service): array
    {
        if ($service['service_type'] === 'excursion') {
            return $this->routes->excursionsByReservationIds($operator, $branchId, [$service['reservation_id']])[$service['reservation_id']]
                ?? throw new OperationNotFound;
        }

        return $this->routes->byRouteIds($operator, $branchId, [$service['route_id']])[$service['route_id']]
            ?? throw new OperationNotFound;
    }

    /**
     * @param  array<string, mixed>  $route
     * @param  array<string, mixed>  $service
     * @param  array<string, mixed>  $mission
     * @param  list<array<string, mixed>>  $stops
     * @return array<string, mixed>
     */
    private function projectSingle(string $operator, array $route, array $service, array $mission, array $stops): array
    {
        $supplierNames = $mission['supplier_id'] === null
            ? []
            : $this->suppliers->supplierNames($operator, [(string) $mission['supplier_id']]);

        return OperationServiceProjection::project(
            self::atWithdrawal($route, $mission), $service, $mission, $stops, $supplierNames, $this->clock->now(),
            $this->fleet->conflicts($operator, [['mission' => $mission, 'detail' => $route]]) !== [],
        );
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

    /**
     * @param  array<string, mixed>  $snapshot
     * @param  array<string, mixed>|null  $event
     * @return array<string, mixed>
     */
    private static function missionFromEventSnapshot(string $missionId, array $snapshot, string $serviceType = 'transfer', ?array $event = null): array
    {
        $assignment = $snapshot['assignment'] ?? null;
        $evidence = $event['evidence'] ?? null;
        $noShowEvidence = ($snapshot['execution_status'] ?? null) === 'no_show' && is_array($evidence)
            ? [
                ...$evidence,
                'reason'      => $event['reason'] ?? '',
                'recorded_at' => OperationText::formatBusinessInstant(new DateTimeImmutable((string) $event['occurred_at'])),
            ]
            : null;

        return [
            'id'               => $missionId,
            'service_type'     => $serviceType,
            'planning_status'  => $snapshot['planning_status'],
            'execution_status' => $snapshot['execution_status'],
            'route_changed'    => (bool) $snapshot['route_changed'],
            'closed'           => (bool) ($snapshot['closed'] ?? false),
            'assignment_kind'  => $assignment['kind'] ?? null,
            'supplier_id'      => $assignment['supplier_id'] ?? null,
            'driver_name'      => $assignment['driver_name'] ?? null,
            'vehicle_label'    => $assignment['vehicle_label'] ?? null,
            'driver_id'        => $assignment['driver_id'] ?? null,
            'vehicle_id'       => $assignment['vehicle_id'] ?? null,
            'no_show_evidence' => $noShowEvidence,
            'revision'         => (int) $snapshot['revision'],
        ];
    }
}
