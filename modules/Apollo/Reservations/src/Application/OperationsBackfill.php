<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use Apollo\Reservations\Contracts\RouteSync;
use Apollo\Reservations\Contracts\RouteSyncRequest;
use Apollo\Reservations\Contracts\TransferRouteKind;
use Apollo\Reservations\Domain\ReservationClock;
use Apollo\Reservations\Domain\ReservationText;
use Ramsey\Uuid\Uuid;

final readonly class OperationsBackfill
{
    private const NAMESPACE_UUID = '9e8f1c3a-4b5d-4e6f-8a1b-2c3d4e5f6a7b';

    public function __construct(
        private ReservationStore $store,
        private RouteSync $routeSync,
        private ReservationClock $clock,
    ) {}

    /** @return array{synced: int, excursions: int, transfers: int, skipped: int} */
    public function syncActive(?string $operator = null): array
    {
        $fromDate = ReservationText::businessDate($this->clock->now());
        $batch = $this->store->activeOperationalTargets($fromDate, $operator);
        $excursions = 0;
        $transfers = 0;

        foreach ($batch['targets'] as $target) {
            if ($target['type'] === 'excursion') {
                $operationId = Uuid::uuid5(
                    self::NAMESPACE_UUID,
                    'backfill:excursion:'.$target['operator_id'].':'.$target['reservation_id'],
                )->toString();
                $request = RouteSyncRequest::forExcursion(
                    $target['operator_id'],
                    $operationId,
                    $target['actor_user_id'],
                    $target['actor_membership_id'],
                    $target['branch_id'],
                    $target['reservation_id'],
                    false,
                    [],
                    $target['occurred_at'],
                    $target['supplier_id'],
                );
            } else {
                $routeId = (string) $target['route_id'];
                $operationId = Uuid::uuid5(
                    self::NAMESPACE_UUID,
                    'backfill:transfer:'.$target['operator_id'].':'.$routeId,
                )->toString();
                $request = new RouteSyncRequest(
                    $target['operator_id'],
                    $operationId,
                    $target['actor_user_id'],
                    $target['actor_membership_id'],
                    $target['branch_id'],
                    $target['reservation_id'],
                    $routeId,
                    false,
                    [],
                    $target['occurred_at'],
                    TransferRouteKind::from((string) $target['kind']),
                );
            }

            $created = $this->store->runInTransaction(fn (): bool => $this->routeSync->syncRoute($request));
            if ($created) {
                if ($target['type'] === 'excursion') {
                    $excursions++;
                } else {
                    $transfers++;
                }
            }
        }

        return [
            'synced'     => $excursions + $transfers,
            'excursions' => $excursions,
            'transfers'  => $transfers,
            'skipped'    => $batch['skipped'],
        ];
    }
}
