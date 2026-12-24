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

    /** @return array<string, mixed>|null */
    public function previous(string $operator, string $operationId): ?array;

    /**
     * @param  list<string>  $routeIds
     * @param  array{planning_status?: string, execution_status?: string, type?: string}  $filters
     * @return array<string, array{service: array<string, mixed>, mission: array<string, mixed>, stops: list<array<string, mixed>>}>
     */
    public function byRouteIds(string $operator, ?string $branchId, array $routeIds, array $filters): array;

    /**
     * @param  list<string>  $reservationIds
     * @param  array{planning_status?: string, execution_status?: string, type?: string}  $filters
     * @return array<string, array{service: array<string, mixed>, mission: array<string, mixed>, stops: list<array<string, mixed>>}>
     */
    public function byExcursionReservationIds(string $operator, ?string $branchId, array $reservationIds, array $filters): array;

    /**
     * Withdrawn missions scheduled for a business date when they were withdrawn, plus those without a recorded schedule.
     *
     * @param  array{planning_status?: string, execution_status?: string, type?: string}  $filters
     * @return list<array{service: array<string, mixed>, mission: array<string, mixed>, stops: list<array<string, mixed>>}>
     */
    public function withdrawnOn(string $operator, ?string $branchId, string $businessDate, array $filters): array;

    /** @return array{service: array<string, mixed>, mission: array<string, mixed>, stops: list<array<string, mixed>>}|null */
    public function findByServiceId(string $operator, ?string $branchId, string $serviceId): ?array;

    /** @return array{service: array<string, mixed>, mission: array<string, mixed>, stops: list<array<string, mixed>>}|null */
    public function findByMissionId(string $operator, ?string $branchId, string $missionId): ?array;

    /**
     * @param  array<string, mixed>  $beforeMission
     * @param  array<string, mixed>  $afterMission
     * @param  array<string, mixed>|null  $evidence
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
    ): array;

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function events(string $operator, string $missionId, int $page): array;
}
