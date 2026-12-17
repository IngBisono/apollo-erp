<?php

declare(strict_types=1);

namespace Apollo\Identity\Contracts;

interface OperatorMembers
{
    /**
     * Lists active internal members of the operator (excluding temporary technical support),
     * ordered by display name and user ID.
     *
     * @return list<array{id: int, name: string}>
     */
    public function list(string $operator): array;

    public function isActive(string $operator, int $userId): bool;
}
