<?php

declare(strict_types=1);

namespace Apollo\Operations\Application;

interface ServiceCostStore
{
    /**
     * Last entry of each service. Services that never had a cost are absent.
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

    /**
     * Entry recorded with this operation identifier.
     *
     * @return array<string, mixed>|null
     */
    public function recorded(string $operator, string $serviceId, string $operationId): ?array;

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} Last entry first. */
    public function history(string $operator, string $serviceId, int $page): array;
}
