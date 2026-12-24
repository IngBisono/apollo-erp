<?php

declare(strict_types=1);

namespace Apollo\Excursions\Infrastructure;

use Apollo\Excursions\Application\ExcursionStore;
use Apollo\Excursions\Contracts\ExcursionDirectory;
use Apollo\Excursions\Domain\AvailabilityEvaluator;
use Apollo\Excursions\Domain\ExcursionText;
use Apollo\Excursions\Domain\PickupPriority;

final readonly class PostgresExcursionDirectory implements ExcursionDirectory
{
    public function __construct(private ExcursionStore $store) {}

    public function excursion(string $operator, string $excursionId): ?array
    {
        $excursion = ExcursionText::isId($excursionId) ? $this->store->findExcursion($operator, $excursionId) : null;

        return $excursion === null ? null : [
            'id'     => $excursion['id'],
            'name'   => $excursion['name'],
            'active' => $excursion['active'],
            'shifts' => array_map(static fn (array $shift): array => [
                'id' => $shift['id'], 'name' => $shift['name'], 'active' => $shift['active'],
            ], $excursion['shifts']),
        ];
    }

    public function orderedIds(string $operator): array
    {
        return $this->store->orderedIds($operator);
    }

    public function availability(string $operator, string $excursionId, string $date, int $adults, int $children, int $infants): ?array
    {
        if (! ExcursionText::isId($excursionId)) {
            return null;
        }
        $excursion = $this->store->findExcursion($operator, $excursionId);
        if ($excursion === null || ! $excursion['active']) {
            return null;
        }

        return [
            ...AvailabilityEvaluator::evaluate($excursion, $date, $adults, $children, $infants),
            'excursion_name' => $excursion['name'],
        ];
    }

    public function hasSupplier(string $operator, string $excursionId, string $supplierId): bool
    {
        if (! ExcursionText::isId($excursionId) || ! ExcursionText::isId($supplierId)) {
            return false;
        }
        $excursion = $this->store->findExcursion($operator, $excursionId);

        return in_array($supplierId, $excursion['supplier_ids'] ?? [], true);
    }

    public function supplierIds(string $operator, string $excursionId): ?array
    {
        if (! ExcursionText::isId($excursionId)) {
            return null;
        }
        $excursion = $this->store->findExcursion($operator, $excursionId);

        return $excursion === null ? null : $excursion['supplier_ids'];
    }

    public function pickup(string $operator, string $excursionId, string $lodgingId, ?string $shiftId, ?string $supplierId = null): ?array
    {
        if (! ExcursionText::isId($excursionId) || ! ExcursionText::isId($lodgingId)
            || ($shiftId !== null && ! ExcursionText::isId($shiftId))
            || ($supplierId !== null && ! ExcursionText::isId($supplierId))) {
            return null;
        }
        $excursion = $this->store->findExcursion($operator, $excursionId);
        if ($excursion === null || ! $excursion['active']) {
            return null;
        }
        if ($shiftId !== null && ! $this->hasActiveShift($excursion['shifts'], $shiftId)) {
            return null;
        }

        $candidates = $this->store->activePickupsForPlace($operator, $excursionId, $lodgingId);
        $selected = PickupPriority::select($candidates, $shiftId, $supplierId);

        return $selected === null ? null : [
            'id'           => $selected['id'],
            'excursion_id' => $selected['excursion_id'],
            'place_id'     => $selected['place_id'],
            'shift_id'     => $selected['shift_id'],
            'supplier_id'  => $selected['supplier_id'],
            'pickup_time'  => $selected['pickup_time'],
            'location'     => $selected['location'],
            'instructions' => $selected['instructions'],
            'active'       => $selected['active'],
            'revision'     => $selected['revision'],
        ];
    }

    /** @param list<array{id: string, name: string, departure_time: string, active: bool}> $shifts */
    private function hasActiveShift(array $shifts, string $shiftId): bool
    {
        foreach ($shifts as $shift) {
            if ($shift['id'] === $shiftId) {
                return $shift['active'];
            }
        }

        return false;
    }
}
