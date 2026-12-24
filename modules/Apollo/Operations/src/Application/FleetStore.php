<?php

declare(strict_types=1);

namespace Apollo\Operations\Application;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Operations\Domain\FleetKind;

interface FleetStore
{
    /**
     * @param  callable(): array<string, mixed>  $work
     * @return array<string, mixed>
     */
    public function atomic(string $operator, string $operationId, callable $work): array;

    /** @return array<string, mixed>|null */
    public function previous(string $operator, string $operationId): ?array;

    /**
     * @param  array{q?: string, active?: bool}  $filters
     * @return array{data: list<array<string, mixed>>, page: int, has_more: bool}
     */
    public function list(string $operator, FleetKind $kind, array $filters, int $page): array;

    /**
     * Every resource of the operator, active ones first, or only the given ones.
     *
     * @param  list<string>|null  $ids
     * @return list<array<string, mixed>>
     */
    public function all(string $operator, FleetKind $kind, ?array $ids = null): array;

    /** @return array<string, mixed>|null */
    public function find(string $operator, FleetKind $kind, string $id): ?array;

    /**
     * Reads the resource holding its row until the transaction ends. Whoever needs both locks the driver first.
     *
     * @return array<string, mixed>|null
     */
    public function lock(string $operator, FleetKind $kind, string $id): ?array;

    /**
     * @param  array<string, mixed>|null  $before
     * @return array<string, mixed>
     */
    public function save(AuthorizedActor $actor, FleetCommand $command, ?array $before): array;

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function history(string $operator, FleetKind $kind, string $id, int $page): array;
}
