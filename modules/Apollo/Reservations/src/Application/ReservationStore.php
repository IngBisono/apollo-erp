<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use Apollo\Identity\Contracts\AuthorizedActor;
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

    /** @param array<string, mixed>|null $before @return array<string, mixed> */
    public function save(AuthorizedActor $actor, ReservationCommand $command, FrozenRate $rate, ?array $before): array;

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function history(string $operator, string $id, int $page): array;
}
