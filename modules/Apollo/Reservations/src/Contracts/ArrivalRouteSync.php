<?php

declare(strict_types=1);

namespace Apollo\Reservations\Contracts;

interface ArrivalRouteSync
{
    /**
     * Synchronizes the operational service and mission inside the caller's active database transaction.
     *
     * @throws OperationalServiceInProgress
     * @throws ArrivalRouteSyncConflict
     */
    public function syncRoute(ArrivalRouteSyncRequest $request): void;
}
