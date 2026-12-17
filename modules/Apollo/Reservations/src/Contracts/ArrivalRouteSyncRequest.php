<?php

declare(strict_types=1);

namespace Apollo\Reservations\Contracts;

final readonly class ArrivalRouteSyncRequest
{
    public function __construct(
        public string $operatorId,
        public string $operationId,
        public int $actorUserId,
        public string $actorMembershipId,
        public ?string $branchId,
        public string $reservationId,
        public string $routeId,
        public bool $isCreate,
        public bool $operationalDetailsChanged,
        public string $occurredAt,
    ) {}
}
