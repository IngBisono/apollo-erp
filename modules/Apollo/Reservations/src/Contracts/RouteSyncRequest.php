<?php

declare(strict_types=1);

namespace Apollo\Reservations\Contracts;

use InvalidArgumentException;

final readonly class RouteSyncRequest
{
    public const CHANGEABLE_FIELDS = ['origin', 'destination', 'scheduled_at', 'mode', 'passengers', 'flight', 'lead_name'];

    /**
     * @param  list<string>  $changedFields
     * @param  ?RouteWithdrawalCause  $withdrawal  Withdraws the service from active operations for this cause.
     * @param  bool  $isReactivation  Returns a service withdrawn by suspension to pending and unassigned.
     * @param  ?string  $scheduledAt  Schedule being withdrawn; required with a withdrawal.
     */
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
        public ?RouteWithdrawalCause $withdrawal = null,
        public bool $isReactivation = false,
        public ?string $scheduledAt = null,
    ) {
        if ((int) $isCreate + (int) ($withdrawal !== null) + (int) $isReactivation > 1
            || (($isCreate || $withdrawal !== null || $isReactivation) && $changedFields !== [])
            || ($withdrawal !== null) !== ($scheduledAt !== null)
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
