<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Reservations\Contracts\TransferRouteKind;
use Apollo\Reservations\Domain\FrozenRate;

interface ReservationStore
{
    /** @param callable(): array<string, mixed> $work @return array<string, mixed> */
    public function atomic(string $operator, string $operationId, callable $work): array;

    /** @return array<string, mixed>|null */
    public function previous(string $operator, string $operationId): ?array;

    /** @return array<string, mixed>|null */
    public function find(string $operator, ?string $branchId, string $id): ?array;

    /** @param array<string, mixed> $filters @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function list(string $operator, ?string $branchId, array $filters, int $page): array;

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
}
