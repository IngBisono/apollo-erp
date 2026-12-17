<?php

declare(strict_types=1);

namespace Apollo\Parties\Application;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Parties\Domain\PartyKind;
use Apollo\Parties\Domain\PartyProfile;

interface PartyStore
{
    /** @param callable(): array $work */
    public function atomic(callable $work): array;

    public function find(string $operator, PartyKind $kind, ?string $agencyId, string $id): ?PartyProfile;

    /** @return list<PartyProfile> */
    public function list(string $operator, PartyKind $kind, ?PartyProfile $agency, bool $agencyAvailable, array $filters, int $page): array;

    public function history(string $operator, PartyProfile $profile, int $page): array;

    public function previous(string $operator, string $operationId): ?array;

    public function operatorOf(int $partnerId): ?string;

    public function hasProfile(string $operator, PartyKind $kind, int $partnerId): bool;

    public function save(string $operator, PartyProfile $profile): void;

    public function audit(AuthorizedActor $actor, PartyCommand $command, ?PartyProfile $before, PartyProfile $after, array $canonicalFields): void;
}
