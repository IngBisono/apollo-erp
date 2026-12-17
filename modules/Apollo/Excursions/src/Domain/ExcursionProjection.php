<?php

declare(strict_types=1);

namespace Apollo\Excursions\Domain;

final class ExcursionProjection
{
    /**
     * @param  array<string, mixed>  $record
     * @param  array<string, ?string>  $supplierNames
     * @return array<string, mixed>
     */
    public static function excursion(array $record, array $supplierNames, bool $includeSuppliers): array
    {
        $projected = [
            'id'                 => $record['id'],
            'name'               => $record['name'],
            'description'        => $record['description'],
            'active'             => $record['active'],
            'duration_minutes'   => $record['duration_minutes'],
            'transport_included' => $record['transport_included'],
            'children_allowed'   => $record['children_allowed'],
            'infants_allowed'    => $record['infants_allowed'],
            'min_passengers'     => $record['min_passengers'],
            'max_passengers'     => $record['max_passengers'],
            'weekdays'           => $record['weekdays'],
            'seasons'            => self::seasons($record['seasons']),
            'closed_dates'       => $record['closed_dates'],
            'shifts'             => self::shifts($record['shifts']),
            'revision'           => $record['revision'],
        ];

        if ($includeSuppliers) {
            $projected['supplier_ids'] = $record['supplier_ids'];
            $projected['suppliers'] = array_map(static fn (string $id): array => [
                'id'   => $id,
                'name' => $supplierNames[$id] ?? null,
            ], $record['supplier_ids']);
        }

        return $projected;
    }

    /**
     * @param  array<string, mixed>|null  $snapshot
     * @return array<string, mixed>|null
     */
    public static function excursionHistoryState(?array $snapshot, bool $includeSuppliers): ?array
    {
        if ($snapshot === null) {
            return null;
        }
        $projected = [
            'id'                 => $snapshot['id'],
            'name'               => $snapshot['name'],
            'description'        => $snapshot['description'],
            'active'             => $snapshot['active'],
            'duration_minutes'   => $snapshot['duration_minutes'],
            'transport_included' => $snapshot['transport_included'],
            'children_allowed'   => $snapshot['children_allowed'],
            'infants_allowed'    => $snapshot['infants_allowed'],
            'min_passengers'     => $snapshot['min_passengers'],
            'max_passengers'     => $snapshot['max_passengers'],
            'weekdays'           => $snapshot['weekdays'],
            'seasons'            => self::seasons($snapshot['seasons']),
            'closed_dates'       => $snapshot['closed_dates'],
            'shifts'             => self::shifts($snapshot['shifts']),
            'revision'           => $snapshot['revision'],
        ];
        if ($includeSuppliers) {
            $projected['supplier_ids'] = $snapshot['supplier_ids'] ?? [];
        }

        return $projected;
    }

    /**
     * @param  list<array{starts_on: string, ends_on: ?string}>  $seasons
     * @return list<array{starts_on: string, ends_on: ?string}>
     */
    private static function seasons(array $seasons): array
    {
        return array_map(static fn (array $season): array => [
            'starts_on' => $season['starts_on'],
            'ends_on'   => $season['ends_on'],
        ], $seasons);
    }

    /**
     * @param  list<array{id: string, name: string, departure_time: string, active: bool}>  $shifts
     * @return list<array{id: string, name: string, departure_time: string, active: bool}>
     */
    private static function shifts(array $shifts): array
    {
        return array_map(static fn (array $shift): array => [
            'id'             => $shift['id'],
            'name'           => $shift['name'],
            'departure_time' => $shift['departure_time'],
            'active'         => (bool) $shift['active'],
        ], $shifts);
    }

    /**
     * @param  array<string, mixed>  $record
     * @param  array<string, string>  $placeNames
     * @param  array<string, array{name: string, departure_time: string}>  $shiftMap
     * @param  array<string, ?string>  $supplierNames
     * @return array<string, mixed>
     */
    public static function pickup(
        array $record,
        array $placeNames,
        array $shiftMap,
        array $supplierNames,
        bool $includeSuppliers,
    ): array {
        $shiftId = $record['shift_id'];
        $shift = $shiftId === null ? null : ($shiftMap[$shiftId] ?? null);

        $projected = [
            'id'                   => $record['id'],
            'excursion_id'         => $record['excursion_id'],
            'place_id'             => $record['place_id'],
            'place_name'           => $placeNames[$record['place_id']] ?? null,
            'shift_id'             => $shiftId,
            'shift_name'           => $shift['name'] ?? null,
            'shift_departure_time' => $shift['departure_time'] ?? null,
            'pickup_time'          => $record['pickup_time'],
            'location'             => $record['location'],
            'instructions'         => $record['instructions'],
            'active'               => $record['active'],
            'revision'             => $record['revision'],
        ];

        if ($includeSuppliers) {
            $supplierId = $record['supplier_id'];
            $projected['supplier_id'] = $supplierId;
            $projected['supplier_name'] = $supplierId === null ? null : ($supplierNames[$supplierId] ?? null);
        }

        return $projected;
    }

    /**
     * @param  array<string, mixed>|null  $snapshot
     * @return array<string, mixed>|null
     */
    public static function pickupHistoryState(?array $snapshot, bool $includeSuppliers): ?array
    {
        if ($snapshot === null) {
            return null;
        }
        $projected = [
            'id'           => $snapshot['id'],
            'excursion_id' => $snapshot['excursion_id'],
            'place_id'     => $snapshot['place_id'],
            'shift_id'     => $snapshot['shift_id'],
            'pickup_time'  => $snapshot['pickup_time'],
            'location'     => $snapshot['location'],
            'instructions' => $snapshot['instructions'],
            'active'       => $snapshot['active'],
            'revision'     => $snapshot['revision'],
        ];
        if ($includeSuppliers) {
            $projected['supplier_id'] = $snapshot['supplier_id'] ?? null;
        }

        return $projected;
    }
}
