<?php

declare(strict_types=1);

namespace Apollo\Operations\Application;

use Apollo\Identity\Contracts\AuthorizedActor;

interface OperationStore
{
    /**
     * @param  callable(): array<string, mixed>  $work
     * @return array<string, mixed>
     */
    public function atomic(string $operator, string $operationId, callable $work): array;

    /**
     * Event recorded with this operation identifier, of a mission, of a regularization or of a cost.
     *
     * @return array<string, mixed>|null
     */
    public function previous(string $operator, string $operationId): ?array;

    /**
     * @param  list<string>  $routeIds
     * @return array<string, array{service: array<string, mixed>, mission: array<string, mixed>, stops: list<array<string, mixed>>}>
     */
    public function byRouteIds(string $operator, ?string $branchId, array $routeIds): array;

    /**
     * @param  list<string>  $reservationIds
     * @return array<string, array{service: array<string, mixed>, mission: array<string, mixed>, stops: list<array<string, mixed>>}>
     */
    public function byExcursionReservationIds(string $operator, ?string $branchId, array $reservationIds): array;

    /**
     * Withdrawn missions scheduled for a business date when they were withdrawn, plus those without a recorded schedule.
     *
     * @return list<array{service: array<string, mixed>, mission: array<string, mixed>, stops: list<array<string, mixed>>}>
     */
    public function withdrawnOn(string $operator, ?string $branchId, string $businessDate): array;

    /**
     * Open unplanned services without a reservation, declared for these business dates.
     *
     * @param  list<string>  $businessDates
     * @return list<array{service: array<string, mixed>, mission: array<string, mixed>, stops: list<array<string, mixed>>}>
     */
    public function unlinkedOn(string $operator, ?string $branchId, array $businessDates): array;

    /**
     * Unplanned services of any date, unresolved ones first and then the oldest ones first.
     *
     * @return array{data: list<array{service: array<string, mixed>, mission: array<string, mixed>, stops: list<array<string, mixed>>}>, page: int, has_more: bool}
     */
    public function unplanned(string $operator, ?string $branchId, ?string $status, int $page): array;

    /**
     * Open supplier services whose latest cost is dated in the period or that have no dated cost yet.
     *
     * @return array{services: array<int, array<string, mixed>>, undated: array<int, array<string, mixed>>}
     */
    public function supplierServicesInPeriod(string $operator, ?string $branchId, string $from, string $to, ?string $supplierId): array;

    /**
     * Slim supplier-service projections for the requested identifiers, including withdrawn and supplier-less ones.
     *
     * @param  list<string>  $serviceIds
     * @return array{services: array<int, array<string, mixed>>, undated: array<int, array<string, mixed>>}
     */
    public function supplierServicesByIds(string $operator, ?string $branchId, array $serviceIds): array;

    /**
     * Open supplier services with a dated latest cost in the period matching the requested statuses, ordered by date and service.
     *
     * @param  list<string>  $statuses
     * @return list<array<string, mixed>>
     */
    public function datedServiceCosts(string $operator, ?string $branchId, string $from, string $to, ?string $supplierId, array $statuses, int $offset, int $limit): array;

    /**
     * Open supplier services that still have no dated cost row.
     *
     * @return array{services: array<int, array<string, mixed>>, undated: array<int, array<string, mixed>>}
     */
    public function uncostedSupplierServices(string $operator, ?string $branchId, ?string $supplierId, bool $active): array;

    /**
     * @param  list<string>  $serviceIds
     * @return list<array{service: array<string, mixed>, mission: array<string, mixed>, stops: list<array<string, mixed>>}>
     */
    public function byServiceIds(string $operator, ?string $branchId, array $serviceIds): array;

    /** @return array{service: array<string, mixed>, mission: array<string, mixed>, stops: list<array<string, mixed>>}|null */
    public function findByServiceId(string $operator, ?string $branchId, string $serviceId): ?array;

    /** @return array{service: array<string, mixed>, mission: array<string, mixed>, stops: list<array<string, mixed>>}|null */
    public function findByMissionId(string $operator, ?string $branchId, string $missionId): ?array;

    /**
     * @param  array<string, mixed>  $beforeMission
     * @param  array<string, mixed>  $afterMission
     * @param  array<string, mixed>|null  $evidence
     * @param  list<string>  $changedFields
     * @return array<string, mixed>
     */
    public function saveMissionChange(
        AuthorizedActor $actor,
        string $operationId,
        string $fingerprint,
        string $eventType,
        ?string $reason,
        array $beforeMission,
        array $afterMission,
        ?array $evidence = null,
        ?string $occurredAt = null,
        array $changedFields = [],
    ): array;

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function events(string $operator, string $missionId, int $page): array;
}
