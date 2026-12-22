<?php

declare(strict_types=1);

namespace Apollo\Reservations\Contracts;

use InvalidArgumentException;

final readonly class RouteSyncRequest
{
    public const CHANGEABLE_FIELDS = ['origin', 'destination', 'scheduled_at', 'mode', 'passengers', 'flight', 'lead_name'];

    /** @param list<string> $changedFields */
    public function __construct(
        public string $operatorId,
        public string $operationId,
        public int $actorUserId,
        public string $actorMembershipId,
        public ?string $branchId,
        public string $reservationId,
        public string $routeId,
        public bool $isCreate,
        public array $changedFields,
        public string $occurredAt,
        public TransferRouteKind $kind,
        public bool $isRemoval = false,
    ) {
        if (($isCreate && $isRemoval)
            || (($isCreate || $isRemoval) && $changedFields !== [])
            || count(array_unique($changedFields)) !== count($changedFields)) {
            throw new InvalidArgumentException('Invalid changed fields list.');
        }
        foreach ($changedFields as $field) {
            if (! in_array($field, self::CHANGEABLE_FIELDS, true)) {
                throw new InvalidArgumentException('Unknown changed field.');
            }
        }
    }
}
