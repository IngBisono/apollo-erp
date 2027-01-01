<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Identity\Contracts\OperatorMembers;
use Apollo\Parties\Contracts\AgencyDirectory;
use Apollo\Parties\Contracts\SupplierRead;
use Apollo\Rates\Contracts\TransferRateOptions;
use Apollo\Rates\Contracts\TransferRateSearch;
use Apollo\Reservations\Contracts\OperationalServiceInProgress;
use Apollo\Reservations\Contracts\OperationalStatusDirectory;
use Apollo\Reservations\Contracts\RouteSync;
use Apollo\Reservations\Contracts\RouteSyncConflict;
use Apollo\Reservations\Contracts\RouteSyncRequest;
use Apollo\Reservations\Contracts\RouteWithdrawalCause;
use Apollo\Reservations\Contracts\SupplierRateReasonRequired;
use Apollo\Reservations\Contracts\TransferRouteKind;
use Apollo\Reservations\Domain\ExcursionReservationInput;
use Apollo\Reservations\Domain\FrozenRate;
use Apollo\Reservations\Domain\OperationalStatusProjection;
use Apollo\Reservations\Domain\RateChoice;
use Apollo\Reservations\Domain\ReservationClock;
use Apollo\Reservations\Domain\ReservationHeaderInput;
use Apollo\Reservations\Domain\ReservationRouteInput;
use Apollo\Reservations\Domain\ReservationSchedule;
use Apollo\Reservations\Domain\ReservationSearch;
use Apollo\Reservations\Domain\ReservationStatus;
use Apollo\Reservations\Domain\ReservationText;
use Apollo\Reservations\Domain\RouteTravelers;
use Apollo\Reservations\Domain\SearchCriterion;
use DateTimeImmutable;
use DateTimeZone;
use InvalidArgumentException;
use LogicException;
use Ramsey\Uuid\Uuid;

final readonly class Reservations
{
    public const PAGE_SIZE = 25;

    public const MAX_PAGE = 1000;

    private const READ = ['reservations.view'];

    private const WRITE = ['reservations.write'];

    private const SUSPEND = ['reservations.suspend'];

    private const CANCEL = ['reservations.cancel'];

    // Provisional pending owner decision on who may restore versions and when a reason is required.
    public const RESTORE_CAPABILITIES = self::WRITE;

    public function __construct(
        private OperatorAccess $access,
        private ActorNames $actors,
        private OperatorMembers $members,
        private ReservationStore $store,
        private CatalogDirectory $catalog,
        private AgencyDirectory $agencies,
        private TransferRateOptions $rates,
        private RouteSync $routeSync,
        private ResolveExcursion $resolveExcursion,
        private ResolveExcursionRate $resolveExcursionRate,
        private SupplierRead $supplierRead,
        private ReservationClock $clock,
        private OperationalStatusDirectory $operations,
    ) {}

    /** @return list<array{id: int, name: string}> */
    public function representatives(): array
    {
        $operator = $this->access->authorizeAny(self::WRITE)->operatorId;

        return $this->members->list($operator);
    }

    /** @param array<string, mixed> $filters @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function list(array $filters, int $page, ?ReservationSearch $search = null): array
    {
        $actor = $this->access->authorizeAny(self::READ);
        $result = $this->store->list($actor->operatorId, $actor->branchId, $filters, $page,
            $search === null ? null : $this->resolveSearch($actor, $search));
        $result['data'] = $this->enrichBatch($actor->operatorId, $result['data']);

        return $result;
    }

    /** @return array{criterion: SearchCriterion, text?: string, origin_ids?: list<string>, destination_ids?: list<string>, agency_ids?: list<string>, contact_ids?: list<string>, representative_ids?: list<int>} */
    private function resolveSearch(AuthorizedActor $actor, ReservationSearch $search): array
    {
        $operator = $actor->operatorId;
        $text = $search->text;

        return ['criterion'                                                                  => $search->criterion, ...match ($search->criterion) {
            SearchCriterion::Code, SearchCriterion::Holder, SearchCriterion::AgencyReference => ['text' => $text],
            SearchCriterion::Origin                                                          => ['origin_ids' => $this->catalog->placeIdsMatching($operator, $text)],
            SearchCriterion::Destination                                                     => ['destination_ids' => $this->catalog->placeIdsMatching($operator, $text)],
            SearchCriterion::OriginDestination                                               => [
                'origin_ids'      => $this->catalog->placeIdsMatching($operator, $text),
                'destination_ids' => $this->catalog->placeIdsMatching($operator, (string) $search->destinationText),
            ],
            SearchCriterion::Agency       => ['agency_ids' => $this->agencies->agencyIdsMatching($operator, $text)],
            SearchCriterion::SalesContact => [
                'contact_ids'        => $this->agencies->contactIdsMatching($operator, $text),
                'representative_ids' => array_keys(array_filter(
                    $this->actors->lookup($this->store->representativeIds($operator, $actor->branchId)),
                    static fn (string $name): bool => str_contains(ReservationText::normalize($name), ReservationText::normalize($text)),
                )),
            ],
        }];
    }

    /** @return array<string, mixed> */
    public function find(string $id): array
    {
        $actor = $this->access->authorizeAny(self::READ);
        if (! ReservationText::isId($id)) {
            throw new ReservationNotFound;
        }
        $row = $this->store->find($actor->operatorId, $actor->branchId, $id) ?? throw new ReservationNotFound;

        return $this->enrichBatch($actor->operatorId, [$row])[0];
    }

    /** @return array<string, mixed> */
    public function operationalStatus(string $id): array
    {
        $actor = $this->access->authorizeAny(self::READ);
        if (! ReservationText::isId($id)) {
            throw new ReservationNotFound;
        }
        $row = $this->store->find($actor->operatorId, $actor->branchId, $id) ?? throw new ReservationNotFound;
        $statuses = $row['type'] === 'transfer'
            ? $this->operations->byRouteIds($actor->operatorId, array_column($row['routes'], 'id'))
            : $this->operations->byExcursionReservationIds($actor->operatorId, [$row['id']]);

        return OperationalStatusProjection::forReservation($row, $statuses);
    }

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function history(string $id, int $page): array
    {
        $actor = $this->access->authorizeAny(self::READ);
        if (! ReservationText::isId($id) || $this->store->find($actor->operatorId, $actor->branchId, $id) === null) {
            throw new ReservationNotFound;
        }
        $result = $this->store->history($actor->operatorId, $id, $page);
        $names = $this->actors->lookup(array_values(array_unique(array_column($result['data'], 'actor_user_id'))));
        $includeSupplier = $this->supplierRead->allowed();
        $result['data'] = array_map(fn (array $event): array => [
            ...$event,
            'actor_name' => $names[$event['actor_user_id']] ?? null,
            'before'     => $event['before'] === null ? null : $this->projectSupplier($event['before'], $includeSupplier),
            'after'      => $this->projectSupplier($event['after'], $includeSupplier),
        ], $result['data']);

        return $result;
    }

    /** @return array<string, mixed> */
    public function apply(ReservationCommand $command): array
    {
        return $this->idempotent(
            $command->reactivate ? [self::SUSPEND, self::WRITE] : [self::WRITE],
            $command->operationId,
            $command->matchesFingerprint(...),
            fn (AuthorizedActor $actor): array => $this->saveCommand($actor, $command),
        );
    }

    /** @return array<string, mixed> */
    public function restore(ReservationRestoreCommand $command): array
    {
        return $this->idempotent(
            [self::RESTORE_CAPABILITIES],
            $command->operationId,
            static fn (string $stored): bool => hash_equals($stored, $command->fingerprint()),
            function (AuthorizedActor $actor) use ($command): array {
                $operator = $actor->operatorId;
                $before = $this->current($operator, $actor->branchId, $command->id, $command->expectedRevision);
                if ($before['status'] === ReservationStatus::Cancelled->value) {
                    throw new ReservationConflict('reservation_cancelled');
                }
                if ($command->sourceRevision >= $before['revision']) {
                    throw new ReservationConflict('invalid_restore_source');
                }
                $sourceSnapshot = $this->store->revisionSnapshot($operator, $command->id, $command->sourceRevision);
                if ($sourceSnapshot === null) {
                    throw new ReservationConflict('invalid_restore_source');
                }

                return $this->saveCommand($actor, $this->buildRestoreCommand($operator, $command, $before, $sourceSnapshot));
            },
        );
    }

    /** @return array<string, mixed> */
    public function changeStatus(ReservationStatusCommand $command): array
    {
        return $this->idempotent(
            [$command->target === ReservationStatus::Cancelled ? self::CANCEL : self::SUSPEND],
            $command->operationId,
            static fn (string $stored): bool => hash_equals($stored, $command->fingerprint()),
            function (AuthorizedActor $actor) use ($command): array {
                $operator = $actor->operatorId;
                $before = $this->current($operator, $actor->branchId, $command->id, $command->expectedRevision);
                $this->requireTransition($before, $command->target);
                $after = $this->store->saveStatus($actor, $command, $before);
                $cause = $command->target === ReservationStatus::Cancelled
                    ? RouteWithdrawalCause::ReservationCancelled
                    : RouteWithdrawalCause::ReservationSuspended;
                if ($before['type'] === 'excursion') {
                    $this->syncExcursion($actor, $command->operationId, $after, withdrawal: $cause);
                } else {
                    $routes = $this->operationalRoutes($operator, $before);
                    $this->syncRoutes($actor, $command->operationId, $after, array_map(
                        static fn (array $route): array => ['route' => $route, 'withdrawal' => $cause],
                        $routes,
                    ));
                }

                return $after;
            },
        );
    }

    /**
     * Runs one change exactly once per operation identifier and replays its recorded result.
     *
     * @param  non-empty-list<non-empty-list<string>>  $capabilities  Every group must be authorized.
     * @param  callable(string, ?string): bool  $matches
     * @param  callable(AuthorizedActor): array<string, mixed>  $work
     * @return array<string, mixed>
     */
    private function idempotent(array $capabilities, string $operationId, callable $matches, callable $work): array
    {
        $actor = $this->authorizeAll($capabilities);
        $operator = $actor->operatorId;

        $saved = $this->store->atomic($operator, $operationId, function () use ($actor, $operator, $capabilities, $operationId, $matches, $work): array {
            $current = $this->authorizeAll($capabilities);
            if ($actor != $current) {
                throw new AccessDenied;
            }
            $previous = $this->store->previous($operator, $operationId);
            if ($previous === null) {
                return $work($current);
            }
            if ($previous['actor_user_id'] !== $current->userId || $previous['actor_membership_id'] !== $current->membershipId
                || ! $matches($previous['fingerprint'], $previous['legacy_route_id'])) {
                throw new ReservationConflict;
            }
            if ($current->branchId !== null && ($previous['after']['branch_id'] ?? null) !== $current->branchId) {
                throw new ReservationNotFound;
            }

            return $previous['after'];
        });

        return $this->enrichBatch($operator, [$saved])[0];
    }

    /** @param non-empty-list<non-empty-list<string>> $capabilities */
    private function authorizeAll(array $capabilities): AuthorizedActor
    {
        foreach ($capabilities as $group) {
            $actor = $this->access->authorizeAny($group);
        }

        return $actor;
    }

    /** @return array<string, mixed> */
    private function current(string $operator, ?string $branchId, string $id, int $expectedRevision, ?string $type = null): array
    {
        $before = $this->store->find($operator, $branchId, $id) ?? throw new ReservationNotFound;
        if ($type !== null && $before['type'] !== $type) {
            throw new ReservationFieldInvalid('type');
        }
        if ($before['revision'] !== $expectedRevision) {
            throw new ReservationConflict;
        }

        return $before;
    }

    /** @param array<string, mixed> $before */
    private function requireTransition(array $before, ReservationStatus $target): void
    {
        $status = ReservationStatus::from($before['status']);
        if ($status === ReservationStatus::Cancelled) {
            throw new ReservationConflict('reservation_cancelled');
        }
        if (! $status->canBecome($target)) {
            throw new ReservationConflict('invalid_status_change');
        }
    }

    /** @return array<string, mixed> */
    private function saveCommand(AuthorizedActor $actor, ReservationCommand $command): array
    {
        $operator = $actor->operatorId;
        if ($command->implicitTransfer) {
            throw new ReservationFieldInvalid('type');
        }
        $before = null;
        if ($command->expectedRevision !== 0) {
            $before = $this->current($operator, $actor->branchId, $command->id, $command->expectedRevision, $command->type());
            if ($command->reactivate) {
                $this->requireTransition($before, ReservationStatus::Active);
                $this->validateReschedule($operator, $command);
            } elseif ($before['status'] === ReservationStatus::Cancelled->value) {
                throw new ReservationConflict('reservation_cancelled');
            }
        } elseif ($this->store->find($operator, null, $command->id) !== null) {
            throw new ReservationConflict;
        }

        $asNew = $command->reactivate || $command->restore !== null;
        $this->validateAttribution($operator, $command, $before, $asNew);
        if ($command->excursion !== null) {
            $excursion = [
                ...$this->resolveExcursion->resolve($operator, $command->excursion, $command->header, $before, $asNew),
                ...$this->resolveExcursionRate->resolve($operator, $command->excursion, $command->header, $before, $command->reactivate),
            ];
            $after = $this->store->save($actor, $command, [], $before, $excursion);
            if ($after['status'] === ReservationStatus::Suspended->value) {
                // Operations receives these changes when the reservation is reactivated.
                return $after;
            }
            $this->syncExcursion(
                $actor,
                $command->operationId,
                $after,
                create: $before === null,
                reactivation: $command->reactivate,
                supplierChosen: ! $command->reactivate && $command->restore === null && $command->excursion->supplierId !== null
                    && $command->excursion->supplierId !== ($before['excursion']['supplier_id'] ?? null),
                supplierReason: $command->excursion->supplierReason,
                changedFields: $before === null || $command->reactivate ? [] : $this->excursionChangedFields($before, $after),
            );

            return $after;
        }

        $beforeRoutes = array_column($before['routes'] ?? [], null, 'id');
        $resolved = [];
        foreach ($command->routes as $route) {
            $existing = $route->id === null ? null : ($beforeRoutes[$route->id] ?? throw new InvalidArgumentException('Route does not belong to this reservation.'));
            [$kind, $portId, $zoneId] = $this->classifyRoute($operator, $route, $asNew ? null : $existing);
            if ($route->flightDepartureAt !== null && $kind !== TransferRouteKind::Departure) {
                throw new InvalidArgumentException('Only departure routes have a flight departure.');
            }
            if (! $route->hasFlightDeparture && ($existing['flight_departure_at'] ?? null) !== null) {
                throw new InvalidArgumentException('Explicit flight_departure_at is required when editing a route that has one.');
            }
            $resolved[] = [
                'kind' => $kind,
                'rate' => $this->resolveRate($operator, $command, $route, $before, $existing, $kind, $portId, $zoneId),
            ];
        }

        $knownRoutes = $command->reactivate ? $this->operationalRoutes($operator, $before) : $beforeRoutes;
        $after = $this->store->save($actor, $command, $resolved, $before);
        if ($after['status'] === ReservationStatus::Suspended->value) {
            // Operations receives these changes when the reservation is reactivated.
            return $after;
        }

        $afterRoutes = array_column($after['routes'], null, 'id');
        $changes = [];
        foreach ($afterRoutes + $knownRoutes as $routeId => $route) {
            $oldRoute = $knownRoutes[$routeId] ?? null;
            $changes[] = match (true) {
                $oldRoute === null              => ['route' => $route, 'create' => true],
                ! isset($afterRoutes[$routeId]) => ['route' => $route, 'withdrawal' => RouteWithdrawalCause::RouteRemoved],
                $command->reactivate            => ['route' => $route, 'reactivation' => true],
                default                         => ['route' => $route, 'fields' => $this->changedFields($oldRoute, $route)],
            };
        }
        $this->syncRoutes($actor, $command->operationId, $after, $changes);

        return $after;
    }

    private function validateReschedule(string $operator, ReservationCommand $command): void
    {
        $suspended = $this->store->lastSuspension($operator, $command->id) ?? throw new LogicException('Suspension history is missing.');
        if (ReservationSchedule::fromSnapshot($suspended) === ReservationSchedule::fromInput($command->routes, $command->excursion)) {
            throw new ReservationConflict('reschedule_required');
        }
        $dates = $command->excursion === null
            ? array_map(static fn (ReservationRouteInput $route): string => $route->businessDate, $command->routes)
            : [$command->excursion->serviceDate];
        if (min($dates) < ReservationText::businessDate($this->clock->now())) {
            throw new ReservationConflict('service_date_past');
        }
    }

    /**
     * Routes whose missions Operations may still hold: the current ones plus those removed while suspended.
     *
     * @param  array<string, mixed>  $reservation
     * @return array<string, array<string, mixed>>
     */
    private function operationalRoutes(string $operator, array $reservation): array
    {
        $routes = array_column($reservation['routes'] ?? [], null, 'id');
        if ($reservation['status'] !== ReservationStatus::Suspended->value) {
            return $routes;
        }

        return $routes + array_column($this->store->lastSuspension($operator, $reservation['id'])['routes'] ?? [], null, 'id');
    }

    /**
     * @param  array<string, mixed>  $reservation
     * @param  array<array-key, array{route: array<string, mixed>, create?: bool, reactivation?: bool, withdrawal?: RouteWithdrawalCause, fields?: list<string>}>  $changes
     */
    private function syncRoutes(AuthorizedActor $actor, string $operationId, array $reservation, array $changes): void
    {
        $usedOperationId = false;
        $occurredAt = gmdate('c');
        try {
            foreach ($changes as $change) {
                $route = $change['route'];
                $withdrawal = $change['withdrawal'] ?? null;
                // Preserve the public operation ID on the first event and give additional missions stable IDs.
                $eventId = $usedOperationId ? Uuid::uuid5($operationId, $route['id'])->toString() : $operationId;
                $recorded = $this->routeSync->syncRoute(new RouteSyncRequest(
                    $actor->operatorId,
                    $eventId,
                    $actor->userId,
                    $actor->membershipId,
                    $reservation['branch_id'],
                    $reservation['id'],
                    $route['id'],
                    $change['create'] ?? false,
                    $change['fields'] ?? [],
                    $occurredAt,
                    TransferRouteKind::from($route['kind']),
                    $withdrawal,
                    $change['reactivation'] ?? false,
                    $withdrawal === null ? null : $route['scheduled_at'],
                ));
                $usedOperationId = $usedOperationId || $recorded;
            }
        } catch (OperationalServiceInProgress) {
            throw new ReservationConflict('service_in_progress');
        } catch (RouteSyncConflict) {
            throw new ReservationConflict;
        }
    }

    /** @param array<string, mixed> $reservation @param list<string> $changedFields */
    private function syncExcursion(
        AuthorizedActor $actor,
        string $operationId,
        array $reservation,
        bool $create = false,
        bool $reactivation = false,
        ?RouteWithdrawalCause $withdrawal = null,
        array $changedFields = [],
        bool $supplierChosen = false,
        ?string $supplierReason = null,
    ): void {
        try {
            $excursion = $reservation['excursion'];
            $scheduledAt = $withdrawal === null ? null : $this->excursionScheduledAt($excursion);
            $this->routeSync->syncRoute(RouteSyncRequest::forExcursion(
                $actor->operatorId,
                $operationId,
                $actor->userId,
                $actor->membershipId,
                $reservation['branch_id'],
                $reservation['id'],
                $create,
                $changedFields,
                gmdate('c'),
                $excursion['supplier_id'] ?? null,
                $withdrawal,
                $reactivation,
                $scheduledAt,
                $supplierChosen,
                $supplierReason,
            ));
        } catch (SupplierRateReasonRequired) {
            throw new ReservationConflict('supplier_rate_reason_required');
        } catch (OperationalServiceInProgress) {
            throw new ReservationConflict('service_in_progress');
        } catch (RouteSyncConflict) {
            throw new ReservationConflict;
        }
    }

    /** @param array<string, mixed> $excursion */
    private function excursionScheduledAt(array $excursion): string
    {
        $time = $excursion['pickup']['time'] ?? $excursion['shift_time'];
        $instant = new DateTimeImmutable(
            $excursion['service_date'].' '.$time.':00',
            new DateTimeZone(ReservationText::BUSINESS_TIMEZONE),
        );

        return ReservationText::formatBusinessInstant($instant);
    }

    /** @param array<string, mixed> $before @param array<string, mixed> $after @return list<string> */
    private function excursionChangedFields(array $before, array $after): array
    {
        $old = $before['excursion'];
        $new = $after['excursion'];
        $fields = [];
        if ($old['excursion_id'] !== $new['excursion_id']) {
            $fields[] = 'excursion';
        }
        if ($old['service_date'] !== $new['service_date']) {
            $fields[] = 'service_date';
        }
        if ($old['shift_id'] !== $new['shift_id']) {
            $fields[] = 'shift';
        }
        if ($old['lodging_id'] !== $new['lodging_id']) {
            $fields[] = 'lodging';
        }
        if ($old['pickup']['time'] !== $new['pickup']['time']
            || $old['pickup']['location'] !== $new['pickup']['location']
            || $old['pickup']['instructions'] !== $new['pickup']['instructions']) {
            $fields[] = 'pickup';
        }
        foreach (['adults', 'children', 'infants'] as $key) {
            if ($before[$key] !== $after[$key]) {
                $fields[] = 'passengers';
                break;
            }
        }
        if (($old['supplier_id'] ?? null) !== ($new['supplier_id'] ?? null)) {
            $fields[] = 'supplier';
        }
        if (($old['details'] ?? null) !== ($new['details'] ?? null)) {
            $fields[] = 'details';
        }

        return $fields;
    }

    /**
     * @param  array<string, mixed>|null  $before
     * @return array{TransferRouteKind, ?string, ?string}
     */
    private function classifyRoute(string $operator, ReservationRouteInput $route, ?array $before): array
    {
        $origin = $this->catalog->placeOn($operator, $route->originId, $route->businessDate);
        $destination = $this->catalog->placeOn($operator, $route->destinationId, $route->businessDate);
        if ($origin === null || $destination === null) {
            throw new InvalidArgumentException('Route places must exist on its business date.');
        }
        if (($before === null || $before['origin_id'] !== $route->originId) && ! $origin['active']) {
            throw new InvalidArgumentException('Origin place must be active.');
        }
        if (($before === null || $before['destination_id'] !== $route->destinationId) && ! $destination['active']) {
            throw new InvalidArgumentException('Destination place must be active.');
        }

        $kind = TransferRouteKind::classify($origin['type'], $destination['type']);

        return match ($kind) {
            TransferRouteKind::Arrival   => [$kind, $route->originId, $destination['zone_id']],
            TransferRouteKind::Departure => [$kind, $route->destinationId, $origin['zone_id']],
            default                      => [$kind, null, null],
        };
    }

    /**
     * @param  array<string, mixed>  $before
     * @param  array<string, mixed>  $sourceSnapshot
     */
    private function buildRestoreCommand(string $operator, ReservationRestoreCommand $command, array $before, array $sourceSnapshot): ReservationCommand
    {
        $source = (string) $sourceSnapshot['source'];
        $agencyReference = $sourceSnapshot['agency_reference'] ?? null;
        $hasAgencyReference = false;
        if ($source === 'agency') {
            $agencyId = (string) ($sourceSnapshot['agency_id'] ?? '');
            $agency = $agencyId !== '' ? $this->agencies->agency($operator, $agencyId) : null;
            $hasAgencyReference = $agencyReference !== null
                || ($agency !== null && $agency['reference_policy'] !== 'unused');
        }

        $header = new ReservationHeaderInput(
            (string) $sourceSnapshot['holder_name'],
            $sourceSnapshot['email'] ?? null,
            $sourceSnapshot['phone'] ?? null,
            (int) $sourceSnapshot['adults'],
            (int) $sourceSnapshot['children'],
            (int) $sourceSnapshot['infants'],
            array_values($sourceSnapshot['members'] ?? []),
            $sourceSnapshot['language'] ?? null,
            $sourceSnapshot['public_notes'] ?? null,
            $sourceSnapshot['internal_notes'] ?? null,
            $source,
            $sourceSnapshot['agency_id'] ?? null,
            $sourceSnapshot['contact_id'] ?? null,
            $agencyReference,
            $hasAgencyReference,
            isset($sourceSnapshot['representative_user_id']) ? (int) $sourceSnapshot['representative_user_id'] : null,
        );

        if (($sourceSnapshot['type'] ?? 'transfer') === 'excursion') {
            $exc = $sourceSnapshot['excursion'];
            $pickup = $exc['pickup'] ?? [];
            $includeSupplier = $this->supplierRead->allowed();

            return new ReservationCommand(
                $command->id,
                $command->operationId,
                $command->expectedRevision,
                $header,
                [],
                new ExcursionReservationInput(
                    (string) $exc['excursion_id'],
                    (string) $exc['service_date'],
                    (string) $exc['shift_id'],
                    $exc['lodging_id'] ?? null,
                    $includeSupplier ? ($exc['supplier_id'] ?? null) : null,
                    $includeSupplier,
                    ($pickup['time_overridden'] ?? false) ? ($pickup['time'] ?? null) : null,
                    ($pickup['location_overridden'] ?? false) ? ($pickup['location'] ?? null) : null,
                    $exc['details'] ?? null,
                    ResolveExcursionRate::choiceFrom($exc),
                ),
                restore: $command,
            );
        }

        $beforeRouteIds = array_flip(array_column($before['routes'] ?? [], 'id'));
        $routes = array_map(static function (array $route) use ($beforeRouteIds): ReservationRouteInput {
            $rate = $route['rate'] ?? null;
            $choice = ($route['rate_status'] ?? null) === 'authorized' && is_array($rate)
                ? RateChoice::authorized((string) $rate['id'], (int) $rate['revision'])
                : RateChoice::pending();
            $routeId = isset($route['id'], $beforeRouteIds[$route['id']]) ? (string) $route['id'] : null;

            return new ReservationRouteInput(
                (string) $route['origin_id'],
                (string) $route['destination_id'],
                ReservationText::parseInstant((string) $route['scheduled_at']),
                (string) $route['mode'],
                $route['flight'] ?? null,
                $choice,
                $routeId,
                $route['lead_name'] ?? null,
                isset($route['adults']) ? (int) $route['adults'] : null,
                isset($route['children']) ? (int) $route['children'] : null,
                isset($route['infants']) ? (int) $route['infants'] : null,
                isset($route['flight_departure_at']) ? ReservationText::parseInstant((string) $route['flight_departure_at']) : null,
            );
        }, $sourceSnapshot['routes'] ?? []);

        return new ReservationCommand(
            $command->id,
            $command->operationId,
            $command->expectedRevision,
            $header,
            $routes,
            restore: $command,
        );
    }

    /** @param array<string, mixed>|null $before */
    private function validateAttribution(string $operator, ReservationCommand $command, ?array $before, bool $asNew = false): void
    {
        $header = $command->header;
        if ($header->source === 'agency') {
            $agencyId = (string) $header->agencyId;
            $agency = $this->agencies->agency($operator, $agencyId);
            if ($agency === null) {
                throw new InvalidArgumentException('Agency not found.');
            }
            if (($asNew || $before === null || $before['agency_id'] !== $agencyId) && ! $agency['available']) {
                throw new InvalidArgumentException('Agency is unavailable.');
            }
            if ($header->contactId !== null
                && ($asNew || $before === null || $before['agency_id'] !== $agencyId || $before['contact_id'] !== $header->contactId)
                && ! $this->agencies->contactAvailable($operator, $agencyId, $header->contactId)) {
                throw new InvalidArgumentException('Agency contact is unavailable.');
            }
            $policy = $agency['reference_policy'];
            $referenceUnchanged = $before !== null && $before['source'] === 'agency'
                && $before['agency_id'] === $agencyId && $before['agency_reference'] === $header->agencyReference;
            if ($policy === 'required' && $header->agencyReference === null) {
                throw new InvalidArgumentException('Agency reference is required.');
            }
            if ($policy === 'unused' && ($asNew || ! $referenceUnchanged) && $header->hasAgencyReference) {
                throw new InvalidArgumentException('Agency reference is disallowed by agency policy.');
            }
            if ($policy === 'optional' && $before !== null && ! $header->hasAgencyReference) {
                throw new InvalidArgumentException('Explicit agency_reference is required when editing.');
            }
        } elseif ($header->source === 'representative') {
            $repId = (int) $header->representativeUserId;
            if (($asNew || $before === null || $before['representative_user_id'] !== $repId) && ! $this->members->isActive($operator, $repId)) {
                throw new InvalidArgumentException('Representative is not an active internal member.');
            }
        }

    }

    /** @param array<string, mixed>|null $before @param array<string, mixed>|null $beforeRoute */
    private function resolveRate(
        string $operator,
        ReservationCommand $command,
        ReservationRouteInput $route,
        ?array $before,
        ?array $beforeRoute,
        TransferRouteKind $kind,
        ?string $portId,
        ?string $zoneId,
    ): FrozenRate {
        $header = $command->header;
        $travelers = RouteTravelers::effective($route->overrides(), [
            'holder_name' => $header->holderName,
            'adults'      => $header->adults,
            'children'    => $header->children,
            'infants'     => $header->infants,
        ]);
        $counts = array_intersect_key($travelers, array_flip(['adults', 'children', 'infants']));
        $choice = $route->rateChoice;

        if ($choice->choice === 'keep') {
            if ($beforeRoute === null) {
                throw new InvalidArgumentException('Keep rate choice requires an existing route.');
            }
            if ($beforeRoute['origin_id'] !== $route->originId
                || $beforeRoute['destination_id'] !== $route->destinationId
                || $beforeRoute['business_date'] !== $route->businessDate
                || $beforeRoute['mode'] !== $route->mode
                || $beforeRoute['kind'] !== $kind->value
                || array_intersect_key($beforeRoute['effective'], $counts) !== $counts
                || $before['agency_id'] !== $header->agencyId) {
                throw new ReservationConflict('rate_selection_required');
            }

            if (! $command->reactivate) {
                return FrozenRate::fromStoredRoute($beforeRoute);
            }
            // Reactivation only keeps a rate that could still be selected today.
            $choice = $beforeRoute['rate'] === null
                ? RateChoice::pending()
                : RateChoice::authorized($beforeRoute['rate']['id'], $beforeRoute['rate']['revision']);
        }

        $options = $portId === null || $zoneId === null ? [] : $this->rates->options($operator, new TransferRateSearch(
            $portId,
            $zoneId,
            $route->businessDate,
            $route->mode,
            array_sum($counts),
            $header->agencyId,
            $kind->value,
        ));

        if ($choice->choice === 'pending') {
            if ($options !== []) {
                throw new ReservationConflict('rate_available');
            }

            return FrozenRate::pending($zoneId);
        }

        foreach ($options as $option) {
            if ($option['id'] === $choice->id && $option['revision'] === $choice->revision) {
                return FrozenRate::authorized((string) $zoneId, $option, $counts['adults'], $counts['children'], $counts['infants']);
            }
        }

        throw new ReservationConflict('rate_changed');
    }

    /** @param array<string, mixed> $before @param array<string, mixed> $after @return list<string> */
    private function changedFields(array $before, array $after): array
    {
        $fields = [];
        foreach (['origin' => 'origin_id', 'destination' => 'destination_id', 'scheduled_at' => 'scheduled_at', 'mode' => 'mode'] as $field => $key) {
            if ($before[$key] !== $after[$key]) {
                $fields[] = $field;
            }
        }
        foreach (['adults', 'children', 'infants'] as $key) {
            if ($before['effective'][$key] !== $after['effective'][$key]) {
                $fields[] = 'passengers';
                break;
            }
        }
        if ($before['flight'] !== $after['flight']) {
            $fields[] = 'flight';
        }
        if ($before['effective']['lead_name'] !== $after['effective']['lead_name']) {
            $fields[] = 'lead_name';
        }

        return $fields;
    }

    /**
     * Batch-resolves place and agency display names without N+1 queries.
     *
     * @param  list<array<string, mixed>>  $reservations
     * @return list<array<string, mixed>>
     */
    private function enrichBatch(string $operator, array $reservations): array
    {
        if ($reservations === []) {
            return [];
        }
        $agencyIds = [];
        $placeIds = [];
        foreach ($reservations as $reservation) {
            if ($reservation['agency_id'] !== null) {
                $agencyIds[$reservation['agency_id']] = true;
            }
            foreach ($reservation['routes'] ?? [] as $route) {
                $placeIds[$route['origin_id']] = true;
                $placeIds[$route['destination_id']] = true;
            }
        }
        $agencyNames = $this->agencies->agencyNames($operator, array_keys($agencyIds));
        $placeNames = $this->catalog->placeNames($operator, array_keys($placeIds));

        $includeSupplier = $this->supplierRead->allowed();

        return array_map(function (array $reservation) use ($agencyNames, $placeNames, $includeSupplier): array {
            $reservation['agency_name'] = $reservation['agency_id'] === null ? null : ($agencyNames[$reservation['agency_id']] ?? null);
            if ($reservation['type'] === 'excursion') {
                return $this->projectSupplier($reservation, $includeSupplier);
            }
            $reservation['routes'] = array_map(static fn (array $route): array => [
                ...$route,
                'origin_name'      => $placeNames[$route['origin_id']] ?? null,
                'destination_name' => $placeNames[$route['destination_id']] ?? null,
            ], $reservation['routes']);

            return $reservation;
        }, $reservations);
    }

    /** @param array<string, mixed> $reservation @return array<string, mixed> */
    private function projectSupplier(array $reservation, bool $includeSupplier): array
    {
        if (! $includeSupplier && $reservation['type'] === 'excursion') {
            unset($reservation['excursion']['supplier_id']);
        }

        return $reservation;
    }
}
