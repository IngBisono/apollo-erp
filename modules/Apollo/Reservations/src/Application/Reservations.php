<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Identity\Contracts\OperatorMembers;
use Apollo\Parties\Contracts\AgencyDirectory;
use Apollo\Rates\Contracts\TransferRateOptions;
use Apollo\Rates\Contracts\TransferRateSearch;
use Apollo\Reservations\Contracts\ArrivalRouteSync;
use Apollo\Reservations\Contracts\ArrivalRouteSyncConflict;
use Apollo\Reservations\Contracts\ArrivalRouteSyncRequest;
use Apollo\Reservations\Contracts\OperationalServiceInProgress;
use Apollo\Reservations\Domain\FrozenRate;
use Apollo\Reservations\Domain\ReservationText;
use Apollo\Reservations\Domain\VoucherProjection;
use InvalidArgumentException;

final readonly class Reservations
{
    public const PAGE_SIZE = 25;

    public const MAX_PAGE = 1000;

    private const READ = ['reservations.view'];

    private const WRITE = ['reservations.write'];

    public function __construct(
        private OperatorAccess $access,
        private ActorNames $actors,
        private OperatorMembers $members,
        private ReservationStore $store,
        private CatalogDirectory $catalog,
        private AgencyDirectory $agencies,
        private TransferRateOptions $rates,
        private ArrivalRouteSync $routeSync,
    ) {}

    /** @return list<array{id: int, name: string}> */
    public function representatives(): array
    {
        $operator = $this->access->authorizeAny(self::WRITE)->operatorId;

        return $this->members->list($operator);
    }

    /** @param array<string, mixed> $filters @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function list(array $filters, int $page): array
    {
        $actor = $this->access->authorizeAny(self::READ);
        $result = $this->store->list($actor->operatorId, $actor->branchId, $filters, $page);
        $result['data'] = $this->enrichBatch($actor->operatorId, $result['data']);

        return $result;
    }

    /** @return array<string, mixed> */
    public function find(string $id): array
    {
        $actor = $this->access->authorizeAny(self::READ);
        if (! ReservationText::isId($id)) {
            throw new ReservationNotFound;
        }
        $row = $this->store->find($actor->operatorId, $actor->branchId, $id) ?? throw new ReservationNotFound;

        return $this->enrichBatch($actor->operatorId, [$row])[0];
    }

    /** @return array<string, mixed> */
    public function voucher(string $id): array
    {
        return VoucherProjection::fromReservation($this->find($id));
    }

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function history(string $id, int $page): array
    {
        $actor = $this->access->authorizeAny(self::READ);
        if (! ReservationText::isId($id) || $this->store->find($actor->operatorId, $actor->branchId, $id) === null) {
            throw new ReservationNotFound;
        }
        $result = $this->store->history($actor->operatorId, $id, $page);
        $names = $this->actors->lookup(array_values(array_unique(array_column($result['data'], 'actor_user_id'))));
        $result['data'] = array_map(fn (array $event): array => [...$event, 'actor_name' => $names[$event['actor_user_id']] ?? null], $result['data']);

        return $result;
    }

    /** @return array<string, mixed> */
    public function apply(ReservationCommand $command): array
    {
        $actor = $this->access->authorizeAny(self::WRITE);
        $operator = $actor->operatorId;

        $saved = $this->store->atomic($operator, $command->operationId, function () use ($actor, $operator, $command): array {
            $current = $this->access->authorizeAny(self::WRITE);
            if ($actor != $current) {
                throw new AccessDenied;
            }
            $previous = $this->store->previous($operator, $command->operationId);
            if ($previous !== null) {
                if ($previous['actor_user_id'] !== $current->userId || $previous['actor_membership_id'] !== $current->membershipId
                    || ! hash_equals($previous['fingerprint'], $command->fingerprint())) {
                    throw new ReservationConflict;
                }
                if ($current->branchId !== null && ($previous['after']['branch_id'] ?? null) !== $current->branchId) {
                    throw new ReservationNotFound;
                }

                return $previous['after'];
            }

            if ($command->expectedRevision === 0) {
                if ($this->store->find($operator, null, $command->id) !== null) {
                    throw new ReservationConflict;
                }
                if ($command->route->rateChoice->choice === 'keep') {
                    throw new InvalidArgumentException('Keep rate choice requires an existing reservation.');
                }
                $before = null;
            } else {
                $before = $this->store->find($operator, $current->branchId, $command->id) ?? throw new ReservationNotFound;
                if ($before['revision'] !== $command->expectedRevision) {
                    throw new ReservationConflict;
                }
            }

            $destinationZoneId = $this->validateReferences($operator, $command, $before);
            $rate = $this->resolveRate($operator, $command, $before, $destinationZoneId);
            $after = $this->store->save($current, $command, $rate, $before);
            $afterRoute = $after['routes'][0];
            $changedFields = [];
            if ($before !== null) {
                $beforeRoute = $before['routes'][0];
                if ($beforeRoute['origin_id'] !== $afterRoute['origin_id']) {
                    $changedFields[] = 'origin';
                }
                if ($beforeRoute['destination_id'] !== $afterRoute['destination_id']) {
                    $changedFields[] = 'destination';
                }
                if ($beforeRoute['scheduled_at'] !== $afterRoute['scheduled_at']) {
                    $changedFields[] = 'scheduled_at';
                }
                if ($beforeRoute['mode'] !== $afterRoute['mode']) {
                    $changedFields[] = 'mode';
                }
                if ($beforeRoute['flight'] !== $afterRoute['flight']) {
                    $changedFields[] = 'flight';
                }
                if ($before['adults'] !== $after['adults']
                    || $before['children'] !== $after['children']
                    || $before['infants'] !== $after['infants']) {
                    $changedFields[] = 'passengers';
                }
            }
            try {
                $this->routeSync->syncRoute(new ArrivalRouteSyncRequest(
                    $operator,
                    $command->operationId,
                    $current->userId,
                    $current->membershipId,
                    $after['branch_id'],
                    $after['id'],
                    $afterRoute['id'],
                    $before === null,
                    $changedFields,
                    gmdate('c'),
                ));
            } catch (OperationalServiceInProgress) {
                throw new ReservationConflict('service_in_progress');
            } catch (ArrivalRouteSyncConflict) {
                throw new ReservationConflict;
            }

            return $after;
        });

        return $this->enrichBatch($operator, [$saved])[0];
    }

    /** @param array<string, mixed>|null $before */
    private function validateReferences(string $operator, ReservationCommand $command, ?array $before): ?string
    {
        $route = $command->route;
        $header = $command->header;
        $beforeRoute = $before['routes'][0] ?? null;

        $origin = $this->catalog->placeOn($operator, $route->originId, $route->businessDate);
        $destination = $this->catalog->placeOn($operator, $route->destinationId, $route->businessDate);
        if ($origin === null || $destination === null
            || ! in_array($origin['type'], ['airport', 'seaport'], true)
            || $destination['type'] !== 'lodging') {
            throw new InvalidArgumentException('Only arrival routes from airport or seaport to lodging are permitted.');
        }
        if (($beforeRoute === null || $beforeRoute['origin_id'] !== $route->originId) && ! $origin['active']) {
            throw new InvalidArgumentException('Origin place must be active.');
        }
        if (($beforeRoute === null || $beforeRoute['destination_id'] !== $route->destinationId) && ! $destination['active']) {
            throw new InvalidArgumentException('Destination place must be active.');
        }

        if ($header->source === 'agency') {
            $agencyId = (string) $header->agencyId;
            $agency = $this->agencies->agency($operator, $agencyId);
            if ($agency === null) {
                throw new InvalidArgumentException('Agency not found.');
            }
            if (($before === null || $before['agency_id'] !== $agencyId) && ! $agency['available']) {
                throw new InvalidArgumentException('Agency is unavailable.');
            }
            if ($header->contactId !== null
                && ($before === null || $before['agency_id'] !== $agencyId || $before['contact_id'] !== $header->contactId)
                && ! $this->agencies->contactAvailable($operator, $agencyId, $header->contactId)) {
                throw new InvalidArgumentException('Agency contact is unavailable.');
            }
            $policy = $agency['reference_policy'];
            $referenceUnchanged = $before !== null && $before['source'] === 'agency'
                && $before['agency_id'] === $agencyId && $before['agency_reference'] === $header->agencyReference;
            if ($policy === 'required' && $header->agencyReference === null) {
                throw new InvalidArgumentException('Agency reference is required.');
            }
            if ($policy === 'unused' && ! $referenceUnchanged && $header->hasAgencyReference) {
                throw new InvalidArgumentException('Agency reference is disallowed by agency policy.');
            }
            if ($policy === 'optional' && $before !== null && ! $header->hasAgencyReference) {
                throw new InvalidArgumentException('Explicit agency_reference is required when editing.');
            }
        } elseif ($header->source === 'representative') {
            $repId = (int) $header->representativeUserId;
            if (($before === null || $before['representative_user_id'] !== $repId) && ! $this->members->isActive($operator, $repId)) {
                throw new InvalidArgumentException('Representative is not an active internal member.');
            }
        }

        return $destination['zone_id'];
    }

    /** @param array<string, mixed>|null $before */
    private function resolveRate(string $operator, ReservationCommand $command, ?array $before, ?string $destinationZoneId): FrozenRate
    {
        $route = $command->route;
        $header = $command->header;
        $choice = $route->rateChoice;

        if ($choice->choice === 'keep') {
            $beforeRoute = $before['routes'][0];
            if ($beforeRoute['origin_id'] !== $route->originId
                || $beforeRoute['destination_id'] !== $route->destinationId
                || $beforeRoute['business_date'] !== $route->businessDate
                || $beforeRoute['mode'] !== $route->mode
                || $before['adults'] !== $header->adults
                || $before['children'] !== $header->children
                || $before['infants'] !== $header->infants
                || $before['agency_id'] !== $header->agencyId) {
                throw new ReservationConflict('rate_selection_required');
            }

            return FrozenRate::fromStoredRoute($beforeRoute);
        }

        $options = $destinationZoneId === null ? [] : $this->rates->options($operator, new TransferRateSearch(
            $route->originId,
            $destinationZoneId,
            $route->businessDate,
            $route->mode,
            $header->totalPassengers(),
            $header->agencyId,
        ));

        if ($choice->choice === 'pending') {
            if ($options !== []) {
                throw new ReservationConflict('rate_available');
            }

            return FrozenRate::pending($destinationZoneId);
        }

        foreach ($options as $option) {
            if ($option['id'] === $choice->id && $option['revision'] === $choice->revision) {
                return FrozenRate::authorized((string) $destinationZoneId, $option, $header->adults, $header->children, $header->infants);
            }
        }

        throw new ReservationConflict('rate_changed');
    }

    /**
     * Batch-resolves place and agency display names without N+1 queries.
     *
     * @param  list<array<string, mixed>>  $reservations
     * @return list<array<string, mixed>>
     */
    private function enrichBatch(string $operator, array $reservations): array
    {
        if ($reservations === []) {
            return [];
        }
        $agencyIds = [];
        $placeIds = [];
        foreach ($reservations as $reservation) {
            if ($reservation['agency_id'] !== null) {
                $agencyIds[$reservation['agency_id']] = true;
            }
            foreach ($reservation['routes'] as $route) {
                $placeIds[$route['origin_id']] = true;
                $placeIds[$route['destination_id']] = true;
            }
        }
        $agencyNames = $this->agencies->agencyNames($operator, array_keys($agencyIds));
        $placeNames = $this->catalog->placeNames($operator, array_keys($placeIds));

        return array_map(static function (array $reservation) use ($agencyNames, $placeNames): array {
            $routes = array_map(static fn (array $route): array => [
                ...$route,
                'origin_name'      => $placeNames[$route['origin_id']] ?? null,
                'destination_name' => $placeNames[$route['destination_id']] ?? null,
            ], $reservation['routes']);

            return [
                ...$reservation,
                'agency_name' => $reservation['agency_id'] === null ? null : ($agencyNames[$reservation['agency_id']] ?? null),
                'routes'      => $routes,
            ];
        }, $reservations);
    }
}
