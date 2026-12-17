<?php

declare(strict_types=1);

namespace Apollo\Identity\Contracts;

interface ActorNames
{
    /**
     * Resolves names for actor IDs already authorized by the caller's audit query.
     * Missing or deleted identities are absent from the result.
     *
     * @param  list<int>  $userIds
     * @return array<int, string>
     */
    public function lookup(array $userIds): array;
}
