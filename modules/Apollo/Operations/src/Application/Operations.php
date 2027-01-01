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
use Apollo\Operations\Domain\ServiceIndicators;
use Apollo\Operations\Domain\ServicePriority;
use Apollo\Operations\Domain\UnplannedServiceProjection;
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

    private const ASSIGNEE_FILTERS = ['driver_id' => true, 'vehicle_id' => true, 'supplier_id' => true];

    public function __construct(
        private OperatorAccess $access,
        private ActorNames $actors,
        private OperationStore $store,
        private OperationalRouteDirectory $routes,
        private SupplierDirectory $suppliers,
        private ExcursionDirectory $excursions,
        private OperationClock $clock,
        private FleetAssignments $fleet,
        private ServicePresenter $services,
        private CommittedCosts $costs,
    ) {}

    /** @return list<array{id: string, name: string, unrated?: bool}> */
    public function suppliers(string $service = 'transport', ?string $excursionId = null, ?string $missionId = null, ?string $supplierId = null): array
    {
        $actor = $this->access->authorizeAny(self::DISPATCH);
        $operator = $actor->operatorId;
        if (($missionId === null) !== ($supplierId === null)) {
            throw new InvalidArgumentException('Preview requires a mission and supplier.');
        }
        if ($excursionId !== null && ($service !== 'excursion' || ! OperationText::isId($excursionId))) {
            throw new InvalidArgumentException('Excursion filter requires excursion supplier service and a valid ID.');
        }

        $suppliers = $this->suppliers->suppliersForService($operator, $service);
        if ($excursionId !== null) {
            $allowed = $this->excursions->supplierIds($operator, $excursionId) ?? throw new OperationNotFound;
            $allowedSet = array_flip($allowed);
            $suppliers = array_values(array_filter($suppliers, static fn (array $supplier): bool => isset($allowedSet[$supplier['id']])));
        }
        if ($missionId === null || $supplierId === null) {
            return $suppliers;
        }

        $bundle = $this->store->findByMissionId($operator, $actor->branchId, $missionId) ?? throw new OperationNotFound;
        $supplier = array_column($suppliers, null, 'id')[$supplierId] ?? throw new OperationNotFound;
        if ($bundle['mission']['closed'] || ($bundle['service']['service_type'] === 'excursion') !== ($service === 'excursion')
            || ($service === 'excursion' && ($this->services->detail($operator, $actor->branchId, $bundle['service'])['excursion_id'] ?? null) !== $excursionId)) {
            throw new OperationNotFound;
        }

        return [[...$supplier, 'unrated' => $this->costs->lacksRate($operator, $supplierId, $bundle['service'], $bundle['mission'])]];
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
        $route = $this->services->detail($actor->operatorId, $actor->branchId, $bundle['service']);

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
     * The whole day is read and evaluated once: the rows, the indicators and the order come from the same instant.
     * Each indicator counts the rows that it would show with the rest of the filters unchanged.
     *
     * @param  array{planning_status?: string, execution_status?: string, type?: string, mode?: string, driver_id?: string, vehicle_id?: string, supplier_id?: string, indicator?: string, sort?: string, closed?: bool}  $filters
     * @return array{data: list<array<string, mixed>>, page: int, has_more: bool, as_of: string, indicators: ?array<string, int>, assignees: list<array{kind: string, id: string, name: ?string}>}
     */
    public function listServices(string $date, array $filters, int $page): array
    {
        $actor = $this->access->authorizeAny(self::VIEW);
        $closed = $filters['closed'] ?? false;
        $indicator = $filters['indicator'] ?? null;
        $byPriority = ($filters['sort'] ?? 'time') === 'priority';
        if ($closed && ($indicator !== null || $byPriority)) {
            throw new InvalidArgumentException('Withdrawn services have neither indicators nor priority.');
        }
        if (count(array_intersect_key($filters, self::ASSIGNEE_FILTERS)) > 1) {
            throw new InvalidArgumentException('Only one assignee can be chosen.');
        }

        $asOf = $this->clock->now();
        $day = $closed
            ? $this->withdrawnOn($actor->operatorId, $actor->branchId, $date)
            : $this->activeOn($actor->operatorId, $actor->branchId, $date);
        usort($day, self::byTime(...));
        $assignees = $this->services->assignees($actor->operatorId, $day);

        $rows = array_map(static fn (array $item): array => [
            ...$item,
            'indicators' => ServiceIndicators::of($item['service']['origin'], $item['mission']['execution_status'], $item['attention']),
            'tier'       => ServicePriority::tier($item['mission']['execution_status'], $item['attention']),
        ], array_values(array_filter($this->services->withAttention($actor->operatorId, $day, $asOf),
            static fn (array $item): bool => self::matches($item, $filters))));
        $indicators = $closed ? null : ServiceIndicators::count(array_column($rows, 'indicators'));
        if ($indicator !== null) {
            $rows = array_values(array_filter($rows, static fn (array $item): bool => in_array($indicator, $item['indicators'], true)));
        }
        if ($byPriority) {
            usort($rows, static fn (array $a, array $b): int => $a['tier'] <=> $b['tier'] ?: self::byTime($a, $b));
        }

        $window = array_slice($rows, ($page - 1) * self::PAGE_SIZE, self::PAGE_SIZE + 1);

        return [
            'data'       => $this->services->project($actor->operatorId, array_slice($window, 0, self::PAGE_SIZE), $asOf),
            'page'       => $page,
            'has_more'   => $page < self::MAX_PAGE && count($window) > self::PAGE_SIZE,
            'as_of'      => OperationText::formatBusinessInstant($asOf),
            'indicators' => $indicators,
            'assignees'  => $assignees,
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

        return $this->services->one($actor->operatorId, $actor->branchId, $bundle);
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
                // Checked here, after the replay lookup, so operations already recorded still answer.
                if ($assignment->kind === 'own' && $assignment->driverId === null) {
                    throw new InvalidArgumentException('Own fleet is assigned by registered driver and vehicle.');
                }
                if ($assignment->driverId !== null && $assignment->vehicleId !== null) {
                    $resources = $this->fleet->lock($operator, $assignment->driverId, $assignment->vehicleId);
                    $after = MissionState::applyAssignment($mission,
                        $assignment->withNames($resources['driver']['name'], $resources['vehicle']['name']), $reason);
                    $overlapAccepted = $this->fleet->ensureAssignable($operator, $mission['id'], $resources,
                        $this->services->detail($operator, $branchId, $service), $reason, $acceptOverlap);

                    return ['assigned', $reason, [...$after, 'overlap_accepted' => $overlapAccepted]];
                }
                // Give the specific conflict before the generic in-progress reason check.
                if ($mission['execution_status'] === 'in_progress' && $reason === null && $assignment->supplierId !== null
                    && $mission['supplier_id'] !== $assignment->supplierId && $this->costs->lacksRate($operator, $assignment->supplierId, $service, $mission)) {
                    CommittedCosts::unratedReason($reason);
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
                $detail = $this->services->detail($operator, $branchId, $service);
                $input->validateAgainstService(
                    UnplannedServiceProjection::operationalInstant($service, $mission['execution_status'], $detail), $now);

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
                if ($mission['assignment_kind'] === 'own' && $mission['driver_id'] === null) {
                    throw new InvalidArgumentException('A typed assignment cannot be kept: replace or remove it.');
                }
                // Keeping the driver and vehicle for the new schedule is subject to the same rules as assigning them.
                if ($mission['driver_id'] !== null) {
                    $resources = $this->fleet->lock($operator, $mission['driver_id'], $mission['vehicle_id']);
                    $after['overlap_accepted'] = $this->fleet->ensureAssignable($operator, $mission['id'], $resources,
                        $this->services->detail($operator, $branchId, $service), $reason, $acceptOverlap);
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

    /** @return list<array<string, mixed>> */
    private function withdrawnOn(string $operator, ?string $branchId, string $date): array
    {
        return array_values(array_filter(
            $this->services->withDetails($operator, $branchId, $this->store->withdrawnOn($operator, $branchId, $date)),
            static fn (array $item): bool => $item['detail']['business_date'] === $date,
        ));
    }

    /** @return list<array<string, mixed>> */
    private function activeOn(string $operator, ?string $branchId, string $date): array
    {
        $items = $this->services->withDetails($operator, $branchId, $this->store->unlinkedOn($operator, $branchId, [$date]));
        $routes = $this->routes->byBusinessDates($operator, $branchId, [$date]);
        foreach ($this->store->byRouteIds($operator, $branchId, array_keys($routes)) as $routeId => $bundle) {
            $items[] = [...$bundle, 'detail' => $routes[$routeId]];
        }
        $excursions = $this->routes->excursionsByBusinessDate($operator, $branchId, $date);
        foreach ($this->store->byExcursionReservationIds($operator, $branchId, array_keys($excursions)) as $reservationId => $bundle) {
            $items[] = [...$bundle, 'detail' => $excursions[$reservationId]];
        }

        return $items;
    }

    /**
     * @param  array<string, mixed>  $item
     * @param  array<string, mixed>  $filters
     */
    private static function matches(array $item, array $filters): bool
    {
        $values = [
            'type'             => $item['service']['service_type'],
            'mode'             => $item['detail']['mode'] ?? null,
            'planning_status'  => $item['mission']['planning_status'],
            'execution_status' => $item['mission']['execution_status'],
            'driver_id'        => $item['mission']['driver_id'],
            'vehicle_id'       => $item['mission']['vehicle_id'],
            'supplier_id'      => $item['mission']['supplier_id'],
        ];
        foreach ($values as $key => $value) {
            if (isset($filters[$key]) && $filters[$key] !== $value) {
                return false;
            }
        }

        return true;
    }

    /**
     * @param  array<string, mixed>  $a
     * @param  array<string, mixed>  $b
     */
    private static function byTime(array $a, array $b): int
    {
        return $a['detail']['sort_instant'] <=> $b['detail']['sort_instant'] ?: $a['service']['id'] <=> $b['service']['id'];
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
            if (in_array($eventType, ['assigned', 'unassigned'], true)) {
                $this->costs->follow($operator, $missionId,
                    assigned: $bundle['mission']['supplier_id'] !== $savedMission['supplier_id'],
                    assignmentReason: $reason, recheck: true);
            }

            return [
                'service' => $bundle['service'],
                'mission' => $savedMission,
                'stops'   => $bundle['stops'],
            ];
        });

        return $this->services->one($operator, $actor->branchId, $result);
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
