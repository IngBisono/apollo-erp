<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

interface SecurityEventQueryStore
{
    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function events(string $operatorId, int $page): array;
}
