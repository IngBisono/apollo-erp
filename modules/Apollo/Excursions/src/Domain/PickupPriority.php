<?php

declare(strict_types=1);

namespace Apollo\Excursions\Domain;

/**
 * Isolated provisional pickup resolution policy (pending final R11 confirmation).
 * Priority: shift+supplier -> supplier -> shift -> general. Active pickups only; null when unmatched.
 */
final class PickupPriority
{
    /**
     * @param  list<array{id: string, excursion_id: string, place_id: string, shift_id: ?string, supplier_id: ?string, pickup_time: string, location: string, instructions: ?string, active: bool, revision: int}>  $candidates
     * @return array{id: string, excursion_id: string, place_id: string, shift_id: ?string, supplier_id: ?string, pickup_time: string, location: string, instructions: ?string, active: bool, revision: int}|null
     */
    public static function select(array $candidates, ?string $shiftId, ?string $supplierId): ?array
    {
        $levels = [];
        if ($shiftId !== null && $supplierId !== null) {
            $levels[] = [$shiftId, $supplierId];
        }
        if ($supplierId !== null) {
            $levels[] = [null, $supplierId];
        }
        if ($shiftId !== null) {
            $levels[] = [$shiftId, null];
        }
        $levels[] = [null, null];

        foreach ($levels as [$wantShift, $wantSupplier]) {
            foreach ($candidates as $candidate) {
                if (! $candidate['active']) {
                    continue;
                }
                if ($candidate['shift_id'] === $wantShift && $candidate['supplier_id'] === $wantSupplier) {
                    return $candidate;
                }
            }
        }

        return null;
    }
}
