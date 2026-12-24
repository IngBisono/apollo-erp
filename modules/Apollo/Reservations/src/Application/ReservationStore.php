<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Reservations\Contracts\TransferRouteKind;
use Apollo\Reservations\Domain\FrozenRate;
use Apollo\Reservations\Domain\SearchCriterion;

interface ReservationStore
{
    /** @param callable(): array<string, mixed> $work @return array<string, mixed> */
    public function atomic(string $operator, string $operationId, callable $work): array;

    /** @return array<string, mixed>|null */
    public function previous(string $operator, string $operationId): ?array;

    /** @return array<string, mixed>|null */
    public function find(string $operator, ?string $branchId, string $id): ?array;

    /**
     * Names owned by other modules arrive in the search already resolved to IDs.
     *
     * @param  array<string, mixed>  $filters
     * @param  array{criterion: SearchCriterion, text?: string, origin_ids?: list<string>, destination_ids?: list<string>, agency_ids?: list<string>, contact_ids?: list<string>, representative_ids?: list<int>}|null  $search
     * @return array{data: list<array<string, mixed>>, page: int, has_more: bool}
     */
    public function list(string $operator, ?string $branchId, array $filters, int $page, ?array $search = null): array;

    /** @return list<int> Users credited as representatives in the visible reservations. */
    public function representativeIds(string $operator, ?string $branchId): array;

    /**
     * @param  list<array{kind: TransferRouteKind, rate: FrozenRate}>  $resolved
     * @param  array<string, mixed>|null  $before
     * @param  array<string, mixed>|null  $excursion
     * @return array<string, mixed>
     */
    public function save(AuthorizedActor $actor, ReservationCommand $command, array $resolved, ?array $before, ?array $excursion = null): array;

    /** @param array<string, mixed> $before @return array<string, mixed> */
    public function saveStatus(AuthorizedActor $actor, ReservationStatusCommand $command, array $before): array;

    /** @return array<string, mixed>|null The reservation exactly as it was when last suspended. */
    public function lastSuspension(string $operator, string $id): ?array;

    /** @return array<string, mixed>|null The normalized snapshot recorded at the given revision. */
    public function revisionSnapshot(string $operator, string $id, int $revision): ?array;

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function history(string $operator, string $id, int $page): array;

    /**
     * @template T
     *
     * @param  callable(): T  $work
     * @return T
     */
    public function runInTransaction(callable $work): mixed;

    /**
     * Active non-withdrawn excursion and transfer targets from $fromDate onward with creation audit metadata,
     * plus the count of active eligible reservations omitted for lacking a creation change row.
     *
     * @return array{
     *     targets: list<array{
     *         type: 'excursion'|'transfer',
     *         operator_id: string,
     *         actor_user_id: int,
     *         actor_membership_id: string,
     *         branch_id: ?string,
     *         reservation_id: string,
     *         route_id: ?string,
     *         kind: ?string,
     *         supplier_id: ?string,
     *         occurred_at: string,
     *     }>,
     *     skipped: int,
     * }
     */
    public function activeOperationalTargets(string $fromDate, ?string $operator = null): array;
}
