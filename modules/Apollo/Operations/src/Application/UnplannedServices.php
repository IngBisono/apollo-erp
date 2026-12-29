<?php

declare(strict_types=1);

namespace Apollo\Operations\Application;

use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Operations\Domain\MissionState;
use Apollo\Operations\Domain\OperationClock;
use Apollo\Operations\Domain\OperationStateConflict;
use Apollo\Operations\Domain\OperationText;
use Apollo\Operations\Domain\RegularizationState;
use Apollo\Operations\Domain\UnplannedServiceInput;
use Apollo\Operations\Domain\UnplannedServicePolicy;
use Apollo\Operations\Domain\UnplannedServiceProjection;
use Apollo\Reservations\Contracts\OperationalRouteDirectory;
use Apollo\Reservations\Contracts\TransferRouteKind;
use InvalidArgumentException;
use Ramsey\Uuid\Uuid;

/**
 * Go-show and urgent agency services: performed before a reservation exists and regularized afterwards by linking
 * them to a route that Reservations created. Their missions use the same operations as any other.
 */
final readonly class UnplannedServices
{
    private const VIEW = ['operations.view'];

    public function __construct(
        private OperatorAccess $access,
        private ActorNames $actors,
        private OperationStore $missions,
        private UnplannedServiceStore $store,
        private ServicePresenter $services,
        private OperationalRouteDirectory $routes,
        private CatalogDirectory $catalog,
        private OperationClock $clock,
        private CommittedCosts $costs,
    ) {}

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool, as_of: string} */
    public function list(?string $status, int $page): array
    {
        $actor = $this->access->authorizeAny(self::VIEW);
        $asOf = $this->clock->now();
        $result = $this->missions->unplanned($actor->operatorId, $actor->branchId, $status, $page);
        $items = $this->services->withDetails($actor->operatorId, $actor->branchId, $result['data']);

        return [
            ...$result,
            'data'  => $this->services->project($actor->operatorId, $this->services->withAttention($actor->operatorId, $items, $asOf), $asOf),
            'as_of' => OperationText::formatBusinessInstant($asOf),
        ];
    }

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function events(string $serviceId, int $page): array
    {
        $actor = $this->access->authorizeAny(self::VIEW);
        $this->visible($actor, $serviceId);
        $result = $this->store->regularizationEvents($actor->operatorId, $serviceId, $page);
        $names = $this->actors->lookup(array_values(array_unique(array_column($result['data'], 'actor_user_id'))));
        $result['data'] = array_map(static fn (array $event): array => [
            ...$event,
            'actor_name' => $names[$event['actor_user_id']] ?? null,
        ], $result['data']);

        return $result;
    }

    /** @return array<string, mixed> */
    public function register(string $operationId, UnplannedServiceInput $input): array
    {
        $fingerprint = self::fingerprint(['action' => 'register_unplanned', 'origin' => $input->origin->value, ...$input->toArray()]);

        return $this->once($operationId, $operationId, $fingerprint, function (AuthorizedActor $actor) use ($operationId, $input, $fingerprint): void {
            UnplannedServicePolicy::ensureWindow($input->origin, $input->scheduledAt, $this->clock->now());
            $types = [];
            foreach ([$input->originId, $input->destinationId] as $placeId) {
                $place = $this->catalog->placeOn($actor->operatorId, $placeId, $input->businessDate);
                if ($place === null || ! $place['active']) {
                    throw new InvalidArgumentException('Places must exist and be active.');
                }
                $types[] = $place['type'];
            }
            $this->store->register($actor, $operationId, $fingerprint, $input, TransferRouteKind::classify($types[0], $types[1])->value);
        });
    }

    /** @return array<string, mixed> */
    public function regularize(
        string $serviceId,
        string $operationId,
        int $expectedRevision,
        string $target,
        string $reason,
        ?string $resolution,
        ?string $routeId,
    ): array {
        RegularizationState::ensureCommand($target, $resolution, $routeId);
        if ($expectedRevision < 1) {
            throw new InvalidArgumentException('Invalid expected revision.');
        }
        $fingerprint = self::fingerprint([
            'action'            => 'regularize',
            'service_id'        => $serviceId,
            'expected_revision' => $expectedRevision,
            'target_status'     => $target,
            'reason'            => $reason,
            'resolution'        => $resolution,
            'route_id'          => $routeId,
        ]);

        return $this->once($serviceId, $operationId, $fingerprint, function (AuthorizedActor $actor) use (
            $serviceId, $operationId, $expectedRevision, $target, $reason, $resolution, $routeId, $fingerprint,
        ): void {
            $this->visible($actor, $serviceId);
            $before = $this->store->lockRegularization($actor->operatorId, $serviceId) ?? throw new OperationNotFound;
            // Whoever held it may have linked the service, and with it changed the branch that sees it.
            ['service' => $service, 'mission' => ['id' => $missionId]] = $this->visible($actor, $serviceId);
            if ($before['revision'] !== $expectedRevision) {
                throw new OperationConflict;
            }
            RegularizationState::ensureTransition($before['status'], $target);

            $save = function (string $eventType, array $mission, array $changes, array $changedFields = []) use ($actor, $operationId, $fingerprint, $reason): void {
                $this->missions->saveMissionChange(
                    $actor,
                    Uuid::uuid5($operationId, $eventType.'.'.$mission['id'])->toString(),
                    $fingerprint,
                    $eventType,
                    $reason,
                    $mission,
                    [...$mission, ...$changes, 'revision' => $mission['revision'] + 1],
                    changedFields: $changedFields,
                );
            };
            $linked = null;
            if ($before['linked_service_id'] !== null) {
                $this->unlink($actor, $serviceId, $before['linked_service_id'], $save);
            } elseif ($target === 'regularized') {
                $linked = $this->link($actor, $serviceId, (string) $routeId, $save);
            } elseif ($target === 'rejected' || $before['status'] === 'rejected') {
                $this->withdrawOrReopen($actor, $serviceId, $target === 'rejected', $save);
            }

            $this->store->saveRegularization(
                $actor,
                $operationId,
                $fingerprint,
                $serviceId,
                $reason,
                $before,
                ['status' => $target, 'resolution' => $resolution, 'linked_service_id' => $linked['id'] ?? null, 'revision' => $before['revision'] + 1],
                self::reservationLink($service),
                self::reservationLink($linked),
            );
            // The service now takes its detail from the route, or again from what was declared.
            $this->costs->follow($actor->operatorId, $missionId);
        });
    }

    /**
     * The route already has an automatic mission. It is withdrawn so that the same trip is not dispatched twice,
     * which is only safe while nobody has worked on it.
     *
     * @param  callable(string, array<string, mixed>, array<string, mixed>, list<string>=): void  $save
     * @return array<string, mixed> The service that the route had originated.
     */
    private function link(AuthorizedActor $actor, string $serviceId, string $routeId, callable $save): array
    {
        $operator = $actor->operatorId;
        if (! OperationText::isId($routeId) || ! isset($this->routes->byRouteIds($operator, $actor->branchId, [$routeId])[$routeId])) {
            throw new InvalidArgumentException('Unknown transfer route.');
        }
        $automaticId = $this->store->routeServiceId($operator, $routeId) ?? throw new OperationConflict('route_not_linkable');
        $this->store->lockMission($operator, $automaticId);
        $this->store->lockMission($operator, $serviceId);

        $automatic = $this->missions->findByServiceId($operator, $actor->branchId, $automaticId) ?? throw new OperationNotFound;
        // Suspending or cancelling the reservation and removing the route also withdraw this mission.
        if ($automatic['mission']['closed'] || $automatic['mission']['execution_status'] !== 'pending'
            || $automatic['mission']['planning_status'] !== 'unassigned') {
            throw new OperationConflict('route_not_linkable');
        }
        $unplanned = $this->visible($actor, $serviceId);
        $declared = UnplannedServiceProjection::detail($unplanned['service']['unplanned']);
        $route = $this->services->detail($operator, $actor->branchId, $automatic['service']);
        UnplannedServicePolicy::ensureLinkableDate($declared['business_date'], $route['business_date']);

        $save('unplanned_linked', $automatic['mission'], [
            'closed' => true, 'closed_cause' => 'unplanned_linked', 'closed_scheduled_at' => $route['scheduled_at'],
        ]);
        self::followDetail($unplanned['mission'], $declared, $route, $save);

        return $automatic['service'];
    }

    /** @param callable(string, array<string, mixed>, array<string, mixed>, list<string>=): void $save */
    private function unlink(AuthorizedActor $actor, string $serviceId, string $automaticId, callable $save): void
    {
        $operator = $actor->operatorId;
        $this->store->lockMission($operator, $automaticId);
        $this->store->lockMission($operator, $serviceId);
        $unplanned = $this->visible($actor, $serviceId);
        if ($actor->branchId !== null && $actor->branchId !== $unplanned['service']['own_branch_id']) {
            // Undoing returns the service to the branch that recorded it, which this actor cannot see.
            throw new AccessDenied;
        }
        if ($unplanned['mission']['closed']) {
            // The reservation withdrew the service: reopening the automatic mission would revive a cancelled trip.
            throw new OperationConflict('invalid_transition');
        }
        $automatic = $this->missions->findByServiceId($operator, $actor->branchId, $automaticId) ?? throw new OperationNotFound;

        $save('unplanned_unlinked', $automatic['mission'], ['closed' => false, 'closed_cause' => null, 'closed_scheduled_at' => null]);
        self::followDetail(
            $unplanned['mission'],
            $this->services->detail($operator, $actor->branchId, $unplanned['service']),
            UnplannedServiceProjection::detail($unplanned['service']['unplanned']),
            $save,
        );
    }

    /**
     * A rejected service that never started leaves the board. It comes back unassigned, because its driver or
     * vehicle may have taken another service meanwhile.
     *
     * @param  callable(string, array<string, mixed>, array<string, mixed>, list<string>=): void  $save
     */
    private function withdrawOrReopen(AuthorizedActor $actor, string $serviceId, bool $withdraw, callable $save): void
    {
        $this->store->lockMission($actor->operatorId, $serviceId);
        ['service' => $service, 'mission' => $mission] = $this->visible($actor, $serviceId);
        if ($withdraw && $mission['execution_status'] === 'pending') {
            $save('unplanned_rejected', $mission, [
                'closed'              => true,
                'closed_cause'        => 'unplanned_rejected',
                'closed_scheduled_at' => $service['unplanned']['scheduled_at'],
                'route_changed'       => false,
            ]);
        } elseif (! $withdraw && $mission['closed']) {
            $save('unplanned_reopened', $mission, [
                ...MissionState::UNASSIGNED, 'closed' => false, 'closed_cause' => null, 'closed_scheduled_at' => null,
            ]);
        }
    }

    /**
     * A pending service follows its new detail like any reservation change: an assigned one asks for a review.
     *
     * @param  array<string, mixed>  $mission
     * @param  array<string, mixed>  $from
     * @param  array<string, mixed>  $to
     * @param  callable(string, array<string, mixed>, array<string, mixed>, list<string>=): void  $save
     */
    private static function followDetail(array $mission, array $from, array $to, callable $save): void
    {
        $changedFields = UnplannedServiceProjection::changedFields($from, $to);
        if ($mission['execution_status'] === 'pending' && $changedFields !== []) {
            $save('route_changed', $mission, ['route_changed' => $mission['planning_status'] === 'assigned'], $changedFields);
        }
    }

    /**
     * @param  array<string, mixed>|null  $service
     * @return array{route_id: string, reservation_id: string}|null
     */
    private static function reservationLink(?array $service): ?array
    {
        return ($service['route_id'] ?? null) === null
            ? null
            : ['route_id' => $service['route_id'], 'reservation_id' => $service['reservation_id']];
    }

    /** @return array<string, mixed> */
    private function visible(AuthorizedActor $actor, string $serviceId): array
    {
        $bundle = OperationText::isId($serviceId)
            ? $this->missions->findByServiceId($actor->operatorId, $actor->branchId, $serviceId)
            : null;

        return $bundle === null || $bundle['service']['unplanned'] === null ? throw new OperationNotFound : $bundle;
    }

    /**
     * Runs one change exactly once per operation identifier. An identical retry changes nothing; both return the
     * service as it is now.
     *
     * @param  callable(AuthorizedActor): void  $work
     * @return array<string, mixed>
     */
    private function once(string $serviceId, string $operationId, string $fingerprint, callable $work): array
    {
        if (! OperationText::isId($operationId)) {
            throw new InvalidArgumentException('Invalid operation identifier.');
        }
        $actor = $this->access->authorizeAny(UnplannedServicePolicy::AUTHORIZING_CAPABILITIES);
        $this->missions->atomic($actor->operatorId, $operationId, function () use ($actor, $operationId, $fingerprint, $work): array {
            $current = $this->access->authorizeAny(UnplannedServicePolicy::AUTHORIZING_CAPABILITIES);
            if ($actor != $current) {
                throw new AccessDenied;
            }
            $previous = $this->missions->previous($current->operatorId, $operationId);
            if ($previous === null) {
                try {
                    $work($current);
                } catch (OperationStateConflict $conflict) {
                    throw new OperationConflict($conflict->errorCode);
                }
            } elseif ($previous['actor_user_id'] !== $current->userId || $previous['actor_membership_id'] !== $current->membershipId
                || ! hash_equals($previous['fingerprint'], $fingerprint)) {
                throw new OperationConflict;
            }

            return [];
        });

        return $this->services->one($actor->operatorId, $actor->branchId, $this->visible($actor, $serviceId));
    }

    /** @param array<string, mixed> $payload */
    private static function fingerprint(array $payload): string
    {
        return hash('sha256', json_encode($payload, JSON_THROW_ON_ERROR));
    }
}
