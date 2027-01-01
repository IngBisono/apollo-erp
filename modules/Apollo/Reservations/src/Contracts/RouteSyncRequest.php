<?php

declare(strict_types=1);

namespace Apollo\Reservations\Contracts;

use InvalidArgumentException;

final readonly class RouteSyncRequest
{
    public const CHANGEABLE_FIELDS = ['origin', 'destination', 'scheduled_at', 'mode', 'passengers', 'flight', 'lead_name'];

    public const EXCURSION_CHANGEABLE_FIELDS = ['excursion', 'service_date', 'shift', 'lodging', 'pickup', 'passengers', 'supplier', 'details'];

    public const SERVICE_TYPES = ['transfer', 'excursion'];

    /**
     * @param  list<string>  $changedFields
     * @param  ?RouteWithdrawalCause  $withdrawal  Withdraws the service from active operations for this cause.
     * @param  bool  $isReactivation  Returns a service withdrawn by suspension to active operations.
     * @param  ?string  $scheduledAt  Schedule being withdrawn; required with a withdrawal.
     */
    public function __construct(
        public string $operatorId,
        public string $operationId,
        public int $actorUserId,
        public string $actorMembershipId,
        public ?string $branchId,
        public string $reservationId,
        public ?string $routeId,
        public bool $isCreate,
        public array $changedFields,
        public string $occurredAt,
        public ?TransferRouteKind $kind,
        public ?RouteWithdrawalCause $withdrawal = null,
        public bool $isReactivation = false,
        public ?string $scheduledAt = null,
        public string $serviceType = 'transfer',
        public ?string $supplierId = null,
        public bool $supplierChosen = false,
        public ?string $supplierReason = null,
    ) {
        if (! in_array($serviceType, self::SERVICE_TYPES, true)
            || (int) $isCreate + (int) ($withdrawal !== null) + (int) $isReactivation > 1
            || (($isCreate || $withdrawal !== null || $isReactivation) && $changedFields !== [])
            || ($withdrawal !== null) !== ($scheduledAt !== null)
            || count(array_unique($changedFields)) !== count($changedFields)) {
            throw new InvalidArgumentException('Invalid route sync request.');
        }

        if ($serviceType === 'transfer') {
            if ($routeId === null || $kind === null || $supplierId !== null) {
                throw new InvalidArgumentException('Transfer route sync requires route and kind without supplier.');
            }
            $allowed = self::CHANGEABLE_FIELDS;
        } else {
            if ($routeId !== null || $kind !== null || $withdrawal === RouteWithdrawalCause::RouteRemoved) {
                throw new InvalidArgumentException('Excursion sync cannot carry route, kind or route_removed.');
            }
            $allowed = self::EXCURSION_CHANGEABLE_FIELDS;
        }

        foreach ($changedFields as $field) {
            if (! in_array($field, $allowed, true)) {
                throw new InvalidArgumentException('Unknown changed field.');
            }
        }
    }

    /** @param list<string> $changedFields */
    public static function forExcursion(
        string $operatorId,
        string $operationId,
        int $actorUserId,
        string $actorMembershipId,
        ?string $branchId,
        string $reservationId,
        bool $isCreate,
        array $changedFields,
        string $occurredAt,
        ?string $supplierId = null,
        ?RouteWithdrawalCause $withdrawal = null,
        bool $isReactivation = false,
        ?string $scheduledAt = null,
        bool $supplierChosen = false,
        ?string $supplierReason = null,
    ): self {
        return new self(
            $operatorId,
            $operationId,
            $actorUserId,
            $actorMembershipId,
            $branchId,
            $reservationId,
            null,
            $isCreate,
            $changedFields,
            $occurredAt,
            null,
            $withdrawal,
            $isReactivation,
            $scheduledAt,
            'excursion',
            $supplierId,
            $supplierChosen,
            $supplierReason,
        );
    }
}
