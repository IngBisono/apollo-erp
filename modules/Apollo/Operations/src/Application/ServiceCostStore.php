<?php

declare(strict_types=1);

namespace Apollo\Operations\Application;

use Apollo\Identity\Contracts\AuthorizedActor;

interface ServiceCostStore
{
    /**
     * Last entry of each service, including the revision of the manual choice still in effect, if any.
     * Services that never had a cost are absent.
     *
     * @param  list<string>  $serviceIds
     * @return array<string, array<string, mixed>>
     */
    public function current(string $operator, array $serviceIds): array;

    /**
     * Adds the next entry to the history of the service. It is dated and signed by the mission event of that revision
     * unless it has its own author.
     *
     * @param  array<string, mixed>  $entry
     * @param  ?array{operation_id: string, actor_user_id: int, actor_membership_id: string, committed_at: string, fingerprint?: string, reason?: ?string}  $author
     */
    public function append(string $operator, string $serviceId, int $revision, string $missionId, int $missionRevision, array $entry, ?array $author = null): void;

    /** Bind a repeated choice to the existing revision without adding another cost. */
    public function recordRepeat(AuthorizedActor $actor, string $operationId, string $serviceId, int $revision, string $fingerprint): void;

    /**
     * Entry returned for this operation identifier, even if it reused an earlier cost.
     *
     * @return array<string, mixed>|null
     */
    public function recorded(string $operator, string $serviceId, string $operationId): ?array;

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} Last entry first. */
    public function history(string $operator, string $serviceId, int $page): array;
}
