<?php

declare(strict_types=1);

namespace Apollo\Operations\Application;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Operations\Domain\UnplannedServiceInput;

interface UnplannedServiceStore
{
    /** Stores the service, its pending mission and its pending regularization. */
    public function register(AuthorizedActor $actor, string $operationId, string $fingerprint, UnplannedServiceInput $input, string $kind): void;

    /**
     * Holds the regularization until the transaction ends. It is always taken before any mission.
     *
     * @return array{status: string, resolution: ?string, linked_service_id: ?string, revision: int}|null
     */
    public function lockRegularization(string $operator, string $serviceId): ?array;

    /**
     * Holds the mission of a service until the transaction ends. The automatic mission of a reservation route is
     * always taken before the mission of the unplanned service linked to it.
     */
    public function lockMission(string $operator, string $serviceId): void;

    /** Service that a reservation route originated, linked or not. */
    public function routeServiceId(string $operator, string $routeId): ?string;

    /**
     * @param  array{status: string, resolution: ?string, linked_service_id: ?string, revision: int}  $before
     * @param  array{status: string, resolution: ?string, linked_service_id: ?string, revision: int}  $after
     * @param  ?array{route_id: string, reservation_id: string}  $linkBefore
     * @param  ?array{route_id: string, reservation_id: string}  $linkAfter
     */
    public function saveRegularization(
        AuthorizedActor $actor,
        string $operationId,
        string $fingerprint,
        string $serviceId,
        string $reason,
        array $before,
        array $after,
        ?array $linkBefore,
        ?array $linkAfter,
    ): void;

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function regularizationEvents(string $operator, string $serviceId, int $page): array;
}
