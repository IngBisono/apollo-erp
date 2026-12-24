<?php

declare(strict_types=1);

namespace Apollo\Operations\Application;

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Operations\Domain\AssignmentInput;
use Apollo\Operations\Domain\MissionState;
use Apollo\Operations\Domain\OperationClock;
use Apollo\Operations\Domain\OperationServiceProjection;
use Apollo\Operations\Domain\OperationStateConflict;
use Apollo\Operations\Domain\OperationText;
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
        private OperationClock $clock,
    ) {}

    /** @return list<array{id: string, name: string}> */
    public function suppliers(): array
    {
        $operator = $this->access->authorizeAny(self::DISPATCH)->operatorId;

        return $this->suppliers->transportSuppliers($operator);
    }

    /**
     * @param  array{planning_status?: string, execution_status?: string, mode?: string, closed?: bool}  $filters
     * @return array{data: list<array<string, mixed>>, page: int, has_more: bool, as_of: string}
     */
    public function listServices(string $date, array $filters, int $page): array
    {
        $actor = $this->access->authorizeAny(self::VIEW);
        $asOf = $this->clock->now();
        $mode = $filters['mode'] ?? null;
        $withdrawn = $filters['closed'] ?? false;
        if ($withdrawn) {
            $bundles = $this->store->withdrawnOn($actor->operatorId, $actor->branchId, $date, $filters);
            $routes = $this->routes->byRouteIds($actor->operatorId, $actor->branchId, array_keys($bundles));
        } else {
            $routes = $this->routes->byBusinessDate($actor->operatorId, $actor->branchId, $date, $mode);
            $bundles = $this->store->byRouteIds($actor->operatorId, $actor->branchId, array_keys($routes), $filters);
        }
        $combined = [];
        foreach ($bundles as $routeId => $bundle) {
            if (! isset($routes[$routeId])) {
                continue;
            }
            $route = self::atWithdrawal($routes[$routeId], $bundle['mission']);
            if ($withdrawn && ($route['business_date'] !== $date || ($mode !== null && $route['mode'] !== $mode))) {
                continue;
            }
            $combined[] = [
                'route'   => $route,
                'service' => $bundle['service'],
                'mission' => $bundle['mission'],
                'stops'   => $bundle['stops'],
            ];
        }
        usort($combined, static fn (array $a, array $b): int => $a['route']['sort_instant'] <=> $b['route']['sort_instant']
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

        return [
            'data'     => array_map(static fn (array $item): array => OperationServiceProjection::project(
                $item['route'],
                $item['service'],
                $item['mission'],
                $item['stops'],
                $supplierNames,
                $asOf,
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
        $routes = $this->routes->byRouteIds($actor->operatorId, $actor->branchId, [$bundle['service']['route_id']]);
        $route = $routes[$bundle['service']['route_id']] ?? throw new OperationNotFound;

        return $this->projectSingle($actor->operatorId, $route, $bundle['service'], $bundle['mission'], $bundle['stops']);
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
    public function assign(string $missionId, string $operationId, int $expectedRevision, AssignmentInput $assignment, ?string $reason): array
    {
        $fingerprint = hash('sha256', json_encode([
            'action'            => 'assign',
            'mission_id'        => $missionId,
            'expected_revision' => $expectedRevision,
            'assignment'        => $assignment->toArray(),
            'reason'            => $reason,
        ], JSON_THROW_ON_ERROR));

        return $this->mutateMission(
            self::DISPATCH,
            $missionId,
            $operationId,
            $expectedRevision,
            $fingerprint,
            function (string $operator, array $mission) use ($assignment, $reason): array {
                if (! $assignment->isClear() && $assignment->kind === 'supplier') {
                    $supplier = $this->suppliers->supplier($operator, (string) $assignment->supplierId);
                    if ($supplier === null || ! $supplier['available'] || ! in_array('transport', $supplier['services'], true)) {
                        throw new InvalidArgumentException('Selected supplier is unavailable or does not provide transport.');
                    }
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
            self::TRANSITION,
            $missionId,
            $operationId,
            $expectedRevision,
            $fingerprint,
            static fn (string $operator, array $mission): array => [
                'execution_transition',
                $reason,
                MissionState::applyTransition($mission, $targetStatus, $reason),
            ],
        );
    }

    /** @return array<string, mixed> */
    public function reviewRoute(string $missionId, string $operationId, int $expectedRevision, ?string $reason): array
    {
        $fingerprint = hash('sha256', json_encode([
            'action'            => 'route_review',
            'mission_id'        => $missionId,
            'expected_revision' => $expectedRevision,
            'reason'            => $reason,
        ], JSON_THROW_ON_ERROR));

        return $this->mutateMission(
            self::DISPATCH,
            $missionId,
            $operationId,
            $expectedRevision,
            $fingerprint,
            static fn (string $operator, array $mission): array => [
                'route_reviewed',
                $reason,
                MissionState::applyRouteReview($mission),
            ],
        );
    }

    /**
     * @param  non-empty-list<string>  $capabilities
     * @param  callable(string, array<string, mixed>): array{0: string, 1: ?string, 2: array<string, mixed>}  $mutate
     * @return array<string, mixed>
     */
    private function mutateMission(
        array $capabilities,
        string $missionId,
        string $operationId,
        int $expectedRevision,
        string $fingerprint,
        callable $mutate,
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
        ): array {
            $current = $this->access->authorizeAny($capabilities);
            if ($actor != $current) {
                throw new AccessDenied;
            }

            $previous = $this->store->previous($operator, $operationId);
            if ($previous !== null) {
                if ($previous['actor_user_id'] !== $current->userId
                    || $previous['actor_membership_id'] !== $current->membershipId
                    || ! hash_equals($previous['fingerprint'], $fingerprint)) {
                    throw new OperationConflict;
                }
                $bundle = $this->store->findByMissionId($operator, $current->branchId, $missionId) ?? throw new OperationNotFound;

                return [
                    'service' => $bundle['service'],
                    'mission' => self::missionFromEventSnapshot($missionId, $previous['after']),
                    'stops'   => $bundle['stops'],
                ];
            }

            $bundle = $this->store->findByMissionId($operator, $current->branchId, $missionId) ?? throw new OperationNotFound;
            if ($bundle['mission']['closed']) {
                throw new OperationConflict('invalid_transition');
            }
            if ($bundle['mission']['revision'] !== $expectedRevision) {
                throw new OperationConflict;
            }

            try {
                [$eventType, $reason, $afterMission] = $mutate($operator, $bundle['mission']);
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
            );

            return [
                'service' => $bundle['service'],
                'mission' => $savedMission,
                'stops'   => $bundle['stops'],
            ];
        });

        $routes = $this->routes->byRouteIds($operator, $actor->branchId, [$result['service']['route_id']]);
        $route = $routes[$result['service']['route_id']] ?? throw new OperationNotFound;

        return $this->projectSingle($operator, $route, $result['service'], $result['mission'], $result['stops']);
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
     * @return array<string, mixed>
     */
    private static function missionFromEventSnapshot(string $missionId, array $snapshot): array
    {
        $assignment = $snapshot['assignment'] ?? null;

        return [
            'id'               => $missionId,
            'planning_status'  => $snapshot['planning_status'],
            'execution_status' => $snapshot['execution_status'],
            'route_changed'    => (bool) $snapshot['route_changed'],
            'closed'           => (bool) ($snapshot['closed'] ?? false),
            'assignment_kind'  => $assignment['kind'] ?? null,
            'supplier_id'      => $assignment['supplier_id'] ?? null,
            'driver_name'      => $assignment['driver_name'] ?? null,
            'vehicle_label'    => $assignment['vehicle_label'] ?? null,
            'revision'         => (int) $snapshot['revision'],
        ];
    }
}
