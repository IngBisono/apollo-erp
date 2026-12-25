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
     * Adds the next entry to the history of the service, dated and signed by the mission event of that revision.
     *
     * @param  array<string, mixed>  $entry
     */
    public function append(string $operator, string $serviceId, int $revision, string $missionId, int $missionRevision, array $entry): void;

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} Last entry first. */
    public function history(string $operator, string $serviceId, int $page): array;
}
