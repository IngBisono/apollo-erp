<?php

declare(strict_types=1);

namespace Apollo\Reservations\Contracts;

interface RouteSync
{
    /**
     * Synchronizes the operational service and mission inside the caller's active database transaction.
     *
     * @return bool Whether the sync recorded an event.
     *
     * @throws OperationalServiceInProgress|RouteSyncConflict
     */
    public function syncRoute(RouteSyncRequest $request): bool;
}
