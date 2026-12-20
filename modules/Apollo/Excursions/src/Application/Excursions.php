<?php

declare(strict_types=1);

namespace Apollo\Excursions\Application;

use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Excursions\Domain\AvailabilityEvaluator;
use Apollo\Excursions\Domain\ExcursionConflict;
use Apollo\Excursions\Domain\ExcursionNotFound;
use Apollo\Excursions\Domain\ExcursionProjection;
use Apollo\Excursions\Domain\ExcursionText;
use Apollo\Excursions\Domain\PickupPriority;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Parties\Contracts\SupplierDirectory;
use DateTimeImmutable;
use InvalidArgumentException;

final readonly class Excursions
{
    public const PAGE_SIZE = 50;

    public const HISTORY_PAGE_SIZE = 25;

    public const MAX_PAGE = 1000;

    public const MAX_ACTIVE_SHIFTS = 20;

    public const MAX_TOTAL_SHIFTS = 60;

    private const READ = ['reservations.view', 'operations.view', 'sales.view', 'finance.view', 'configuration.manage'];

    private const WRITE = ['configuration.manage'];

    private const SUPPLIER_READ = ['reservations.view', 'reservations.write', 'operations.view', 'operations.dispatch', 'finance.view', 'configuration.manage'];

    public function __construct(
        private OperatorAccess $access,
        private ActorNames $actors,
        private ExcursionStore $store,
        private CatalogDirectory $catalog,
        private SupplierDirectory $suppliers,
    ) {}

    /**
     * @param  array{name?: string, active?: bool}  $filters
     * @return array{data: list<array<string, mixed>>, page: int, has_more: bool}
     */
    public function listExcursions(array $filters, int $page): array
    {
        $operator = $this->access->authorizeAny(self::READ)->operatorId;
        $includeSuppliers = $this->canSeeSuppliers();
        $result = $this->store->listExcursions($operator, $filters, $page);
        $result['data'] = $this->projectExcursions($operator, $result['data'], $includeSuppliers);

        return $result;
    }

    /** @return array<string, mixed> */
    public function findExcursion(string $id): array
    {
        $operator = $this->access->authorizeAny(self::READ)->operatorId;
        if (! ExcursionText::isId($id)) {
            throw new ExcursionNotFound;
        }
        $includeSuppliers = $this->canSeeSuppliers();
        $row = $this->store->findExcursion($operator, $id) ?? throw new ExcursionNotFound;

        return $this->projectExcursions($operator, [$row], $includeSuppliers)[0];
    }

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function excursionHistory(string $id, int $page): array
    {
        $operator = $this->access->authorizeAny(self::READ)->operatorId;
        $includeSuppliers = $this->canSeeSuppliers();
        if (! ExcursionText::isId($id) || $this->store->findExcursion($operator, $id) === null) {
            throw new ExcursionNotFound;
        }

        $result = $this->store->history($operator, 'excursions', $id, $page);
        $names = $this->actors->lookup(array_values(array_unique(array_column($result['data'], 'actor_user_id'))));
        $result['data'] = array_map(static fn (array $event): array => [
            ...$event,
            'before'     => ExcursionProjection::excursionHistoryState($event['before'], $includeSuppliers),
            'after'      => ExcursionProjection::excursionHistoryState($event['after'], $includeSuppliers),
            'actor_name' => $names[$event['actor_user_id']] ?? null,
        ], $result['data']);

        return $result;
    }

    /** @return array<string, mixed> */
    public function applyExcursion(ExcursionCommand $command): array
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
                    || $previous['entity'] !== 'excursions' || ! hash_equals($previous['fingerprint'], $command->fingerprint())) {
                    throw new ExcursionConflict;
                }

                return $previous['after'];
            }

            if ($command->expectedRevision === 0) {
                $this->store->lockExcursion($operator, $command->id);
                if ($this->store->findExcursion($operator, $command->id) !== null) {
                    throw new ExcursionConflict;
                }
                $before = null;
            } else {
                $this->store->lockExcursion($operator, $command->id);
                $before = $this->store->findExcursion($operator, $command->id) ?? throw new ExcursionNotFound;
                if ($before['revision'] !== $command->expectedRevision) {
                    throw new ExcursionConflict;
                }
            }

            $priorSuppliers = $before['supplier_ids'] ?? [];
            foreach ($command->input->supplierIds as $supplierId) {
                if (in_array($supplierId, $priorSuppliers, true)) {
                    continue;
                }
                $supplier = $this->suppliers->supplier($operator, $supplierId);
                if ($supplier === null || ! $supplier['available'] || ! in_array('excursion', $supplier['services'], true)) {
                    throw new InvalidArgumentException('Assigned excursion supplier must be active and provide excursion service.');
                }
            }

            $resolvedShifts = $this->resolveShifts($command, $before['shifts'] ?? []);

            return $this->store->saveExcursion($current, $command, $resolvedShifts, $before);
        });

        return $this->projectExcursions($operator, [$saved], true)[0];
    }

    /**
     * @param  array{place_id?: string, shift_id?: string, active?: bool}  $filters
     * @return array{data: list<array<string, mixed>>, page: int, has_more: bool}
     */
    public function listPickups(string $excursionId, array $filters, int $page): array
    {
        $operator = $this->access->authorizeAny(self::READ)->operatorId;
        $includeSuppliers = $this->canSeeSuppliers();
        if (! ExcursionText::isId($excursionId)) {
            throw new ExcursionNotFound;
        }
        $excursion = $this->store->findExcursion($operator, $excursionId) ?? throw new ExcursionNotFound;
        $result = $this->store->listPickups($operator, $excursionId, $filters, $page);
        $result['data'] = $this->projectPickups($operator, $excursion, $result['data'], $includeSuppliers);

        return $result;
    }

    /** @return array<string, mixed> */
    public function findPickup(string $excursionId, string $pickupId): array
    {
        $operator = $this->access->authorizeAny(self::READ)->operatorId;
        $includeSuppliers = $this->canSeeSuppliers();
        if (! ExcursionText::isId($excursionId) || ! ExcursionText::isId($pickupId)) {
            throw new ExcursionNotFound;
        }
        $excursion = $this->store->findExcursion($operator, $excursionId) ?? throw new ExcursionNotFound;
        $pickup = $this->store->findPickup($operator, $excursionId, $pickupId) ?? throw new ExcursionNotFound;

        return $this->projectPickups($operator, $excursion, [$pickup], $includeSuppliers)[0];
    }

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function pickupHistory(string $excursionId, string $pickupId, int $page): array
    {
        $operator = $this->access->authorizeAny(self::READ)->operatorId;
        $includeSuppliers = $this->canSeeSuppliers();
        if (! ExcursionText::isId($excursionId) || ! ExcursionText::isId($pickupId)
            || $this->store->findPickup($operator, $excursionId, $pickupId) === null) {
            throw new ExcursionNotFound;
        }

        $result = $this->store->history($operator, 'pickups', $pickupId, $page);
        $names = $this->actors->lookup(array_values(array_unique(array_column($result['data'], 'actor_user_id'))));
        $result['data'] = array_map(static fn (array $event): array => [
            ...$event,
            'before'     => ExcursionProjection::pickupHistoryState($event['before'], $includeSuppliers),
            'after'      => ExcursionProjection::pickupHistoryState($event['after'], $includeSuppliers),
            'actor_name' => $names[$event['actor_user_id']] ?? null,
        ], $result['data']);

        return $result;
    }

    /** @return array<string, mixed> */
    public function applyPickup(PickupCommand $command): array
    {
        $actor = $this->access->authorizeAny(self::WRITE);
        $operator = $actor->operatorId;
        $today = ExcursionText::businessDate(new DateTimeImmutable);

        $result = $this->store->atomic($operator, $command->operationId, function () use ($actor, $operator, $command, $today): array {
            $current = $this->access->authorizeAny(self::WRITE);
            if ($actor != $current) {
                throw new AccessDenied;
            }

            $previous = $this->store->previous($operator, $command->operationId);
            $this->store->lockExcursion($operator, $command->excursionId);
            $excursion = $this->store->findExcursion($operator, $command->excursionId) ?? throw new ExcursionNotFound;
            if ($previous !== null) {
                if ($previous['actor_user_id'] !== $current->userId || $previous['actor_membership_id'] !== $current->membershipId
                    || $previous['entity'] !== 'pickups' || ! hash_equals($previous['fingerprint'], $command->fingerprint())) {
                    throw new ExcursionConflict;
                }

                return ['pickup' => $previous['after'], 'excursion' => $excursion];
            }

            if ($command->expectedRevision === 0) {
                if ($this->store->findPickup($operator, $command->excursionId, $command->id) !== null) {
                    throw new ExcursionConflict;
                }
                $before = null;
            } else {
                $before = $this->store->findPickup($operator, $command->excursionId, $command->id) ?? throw new ExcursionNotFound;
                if ($before['revision'] !== $command->expectedRevision) {
                    throw new ExcursionConflict;
                }
            }

            $place = $this->catalog->placeOn($operator, $command->input->placeId, $today);
            if ($place === null || $place['type'] !== 'lodging') {
                throw new InvalidArgumentException('Pickup place must be a lodging.');
            }
            if (($before === null || $before['place_id'] !== $command->input->placeId) && ! $place['active']) {
                throw new InvalidArgumentException('Pickup lodging must be active.');
            }

            if ($command->input->shiftId !== null) {
                $shift = $this->findShift($excursion['shifts'], $command->input->shiftId);
                if ($shift === null) {
                    throw new InvalidArgumentException('Pickup shift must belong to the excursion.');
                }
                if (($before === null || $before['shift_id'] !== $command->input->shiftId) && ! $shift['active']) {
                    throw new InvalidArgumentException('Pickup shift must be active.');
                }
            }

            if ($command->input->supplierId !== null) {
                if (! in_array($command->input->supplierId, $excursion['supplier_ids'], true)
                    && ($before === null || $before['supplier_id'] !== $command->input->supplierId || $command->input->active)) {
                    throw new InvalidArgumentException('Pickup supplier must belong to the excursion.');
                }
                if ($before === null || $before['supplier_id'] !== $command->input->supplierId) {
                    $supplier = $this->suppliers->supplier($operator, $command->input->supplierId);
                    if ($supplier === null || ! $supplier['available'] || ! in_array('excursion', $supplier['services'], true)) {
                        throw new InvalidArgumentException('Pickup supplier must be active and provide excursion service.');
                    }
                }
            }

            return ['pickup' => $this->store->savePickup($current, $command, $before), 'excursion' => $excursion];
        });

        return $this->projectPickups($operator, $result['excursion'], [$result['pickup']], true)[0];
    }

    /** @return array<string, mixed> */
    public function availability(string $id, string $date, int $adults, int $children, int $infants): array
    {
        $operator = $this->access->authorizeAny(self::READ)->operatorId;
        if (! ExcursionText::isId($id)) {
            throw new ExcursionNotFound;
        }
        $excursion = $this->store->findExcursion($operator, $id) ?? throw new ExcursionNotFound;

        return AvailabilityEvaluator::evaluate($excursion, $date, $adults, $children, $infants);
    }

    /** @return array<string, mixed>|null */
    public function resolvePickup(string $id, string $placeId, ?string $shiftId, ?string $supplierId): ?array
    {
        $operator = $this->access->authorizeAny(self::READ)->operatorId;
        $includeSuppliers = $this->canSeeSuppliers();
        if (! $includeSuppliers && $supplierId !== null) {
            throw new AccessDenied;
        }
        if (! ExcursionText::isId($placeId)
            || ($shiftId !== null && ! ExcursionText::isId($shiftId))
            || ($supplierId !== null && ! ExcursionText::isId($supplierId))) {
            throw new InvalidArgumentException('Invalid pickup resolution query.');
        }
        if (! ExcursionText::isId($id)) {
            throw new ExcursionNotFound;
        }
        $excursion = $this->store->findExcursion($operator, $id) ?? throw new ExcursionNotFound;
        if ($shiftId !== null) {
            $shift = $this->findShift($excursion['shifts'], $shiftId);
            if ($shift === null || ! $shift['active']) {
                throw new InvalidArgumentException('Pickup resolution shift must be active for the excursion.');
            }
        }
        if (! $excursion['active']) {
            return null;
        }

        $candidates = $this->store->activePickupsForPlace($operator, $id, $placeId);
        $selected = PickupPriority::select($candidates, $shiftId, $supplierId);
        if ($selected === null) {
            return null;
        }

        return $this->projectPickups($operator, $excursion, [$selected], $includeSuppliers)[0];
    }

    private function canSeeSuppliers(): bool
    {
        try {
            $this->access->authorizeAny(self::SUPPLIER_READ);

            return true;
        } catch (AccessDenied) {
            return false;
        }
    }

    /**
     * @param  list<array{id: string, name: string, departure_time: string, active: bool}>  $beforeShifts
     * @return list<array{id: string, name: string, departure_time: string, active: bool}>
     */
    private function resolveShifts(ExcursionCommand $command, array $beforeShifts): array
    {
        $resolved = [];
        $seen = [];
        $activeCount = 0;
        foreach ($command->input->shifts as $item) {
            $shiftId = $item['id'] ?? $this->store->nextId();
            if (isset($seen[$shiftId])) {
                throw new InvalidArgumentException('Duplicate shift identifier.');
            }
            $seen[$shiftId] = true;
            if ($item['active']) {
                $activeCount++;
            }
            $resolved[] = [
                'id'             => $shiftId,
                'name'           => $item['name'],
                'departure_time' => $item['departure_time'],
                'active'         => $item['active'],
            ];
        }
        if ($command->input->active && $activeCount === 0) {
            throw new InvalidArgumentException('An active excursion requires at least one active shift.');
        }
        if ($activeCount > self::MAX_ACTIVE_SHIFTS) {
            throw new InvalidArgumentException('An excursion cannot have more than 20 active shifts.');
        }

        // Shifts removed from input remain retained as inactive so future reservations never break.
        foreach ($beforeShifts as $old) {
            if (isset($seen[$old['id']])) {
                continue;
            }
            $resolved[] = [
                'id'             => $old['id'],
                'name'           => $old['name'],
                'departure_time' => $old['departure_time'],
                'active'         => false,
            ];
        }
        if (count($resolved) > self::MAX_TOTAL_SHIFTS) {
            throw new InvalidArgumentException('Total shifts per excursion cannot exceed 60.');
        }

        return $resolved;
    }

    /**
     * @param  list<array{id: string, name: string, departure_time: string, active: bool}>  $shifts
     * @return array{id: string, name: string, departure_time: string, active: bool}|null
     */
    private function findShift(array $shifts, string $shiftId): ?array
    {
        foreach ($shifts as $shift) {
            if ($shift['id'] === $shiftId) {
                return $shift;
            }
        }

        return null;
    }

    /**
     * @param  list<array<string, mixed>>  $rows
     * @return list<array<string, mixed>>
     */
    private function projectExcursions(string $operator, array $rows, bool $includeSuppliers): array
    {
        if ($rows === []) {
            return [];
        }
        $supplierNames = [];
        if ($includeSuppliers) {
            $ids = [];
            foreach ($rows as $row) {
                foreach ($row['supplier_ids'] as $sid) {
                    $ids[$sid] = true;
                }
            }
            if ($ids !== []) {
                $supplierNames = $this->suppliers->supplierNames($operator, array_keys($ids));
            }
        }

        return array_map(
            static fn (array $row): array => ExcursionProjection::excursion($row, $supplierNames, $includeSuppliers),
            $rows,
        );
    }

    /**
     * @param  array<string, mixed>  $excursion
     * @param  list<array<string, mixed>>  $rows
     * @return list<array<string, mixed>>
     */
    private function projectPickups(string $operator, array $excursion, array $rows, bool $includeSuppliers): array
    {
        if ($rows === []) {
            return [];
        }
        $placeIds = [];
        $supplierIds = [];
        foreach ($rows as $row) {
            $placeIds[$row['place_id']] = true;
            if ($includeSuppliers && $row['supplier_id'] !== null) {
                $supplierIds[$row['supplier_id']] = true;
            }
        }
        $placeNames = $this->catalog->placeNames($operator, array_keys($placeIds));
        $supplierNames = $supplierIds === [] ? [] : $this->suppliers->supplierNames($operator, array_keys($supplierIds));

        $shiftMap = [];
        foreach ($excursion['shifts'] as $shift) {
            $shiftMap[$shift['id']] = ['name' => $shift['name'], 'departure_time' => $shift['departure_time']];
        }

        return array_map(
            static fn (array $row): array => ExcursionProjection::pickup($row, $placeNames, $shiftMap, $supplierNames, $includeSuppliers),
            $rows,
        );
    }
}
