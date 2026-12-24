<?php

declare(strict_types=1);

namespace Apollo\Excursions\Application;

use Apollo\Identity\Contracts\AuthorizedActor;

interface ExcursionStore
{
    public function nextId(): string;

    /**
     * @param  callable(): array<string, mixed>  $work
     * @return array<string, mixed>
     */
    public function atomic(string $operator, string $operationId, callable $work): array;

    /** @return array<string, mixed>|null */
    public function previous(string $operator, string $operationId): ?array;

    /**
     * @param  array{name?: string, active?: bool}  $filters
     * @return array{data: list<array<string, mixed>>, page: int, has_more: bool}
     */
    public function listExcursions(string $operator, array $filters, int $page): array;

    /** @return array<string, mixed>|null */
    public function findExcursion(string $operator, string $id): ?array;

    /** @return list<string> */
    public function orderedIds(string $operator): array;

    public function lockExcursion(string $operator, string $excursionId): void;

    /**
     * @param  list<array{id: string, name: string, departure_time: string, active: bool}>  $resolvedShifts
     * @param  array<string, mixed>|null  $before
     * @return array<string, mixed>
     */
    public function saveExcursion(AuthorizedActor $actor, ExcursionCommand $command, array $resolvedShifts, ?array $before): array;

    /**
     * @param  array{place_id?: string, shift_id?: string, active?: bool}  $filters
     * @return array{data: list<array<string, mixed>>, page: int, has_more: bool}
     */
    public function listPickups(string $operator, string $excursionId, array $filters, int $page): array;

    /** @return array<string, mixed>|null */
    public function findPickup(string $operator, string $excursionId, string $pickupId): ?array;

    /** @return list<array<string, mixed>> */
    public function activePickupsForPlace(string $operator, string $excursionId, string $placeId): array;

    /**
     * @param  array<string, mixed>|null  $before
     * @return array<string, mixed>
     */
    public function savePickup(AuthorizedActor $actor, PickupCommand $command, ?array $before): array;

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function history(string $operator, string $entity, string $entityId, int $page): array;
}
