<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

interface ExpenseStore
{
    /** @param array<string, mixed> $expense */
    public function save(string $operator, array $expense): void;

    /** @return ?array<string, mixed> */
    public function find(string $operator, ?string $branchId, string $id): ?array;

    /**
     * @param  array<string, mixed>  $filters
     * @return array{data: list<array<string, mixed>>, page: int, has_more: bool}
     */
    public function list(string $operator, ?string $branchId, array $filters, int $page): array;

    /** @param array<string, mixed> $void */
    public function void(string $operator, string $id, array $void): void;
}
