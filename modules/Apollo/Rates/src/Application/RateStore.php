<?php

declare(strict_types=1);

namespace Apollo\Rates\Application;

interface RateStore
{
    public const PAGE_SIZE = 25;

    public const MAX_PAGE = 1000;

    public function atomic(string $operator, string $operationId, callable $work): array;

    public function previous(string $operator, string $operationId): ?array;

    public function find(string $operator, string $id): ?array;

    public function history(string $operator, string $id, int $page): array;
}
