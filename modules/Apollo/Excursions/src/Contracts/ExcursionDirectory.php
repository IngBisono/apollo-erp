<?php

declare(strict_types=1);

namespace Apollo\Excursions\Contracts;

interface ExcursionDirectory
{
    /**
     * Evaluates excursion availability and active shifts for an America/Santo_Domingo business date.
     *
     * @return array{
     *     excursion_id: string,
     *     excursion_name: string,
     *     date: string,
     *     available: bool,
     *     reasons: list<string>,
     *     shifts: list<array{id: string, name: string, departure_time: string}>
     * }|null
     */
    public function availability(string $operator, string $excursionId, string $date, int $adults, int $children, int $infants): ?array;

    public function hasSupplier(string $operator, string $excursionId, string $supplierId): bool;

    /**
     * Returns configured supplier IDs for an excursion, or null when the excursion does not exist.
     *
     * @return list<string>|null
     */
    public function supplierIds(string $operator, string $excursionId): ?array;

    /**
     * Resolves the highest-priority active pickup point for excursion + lodging (+ optional shift/supplier).
     * Returns null when the excursion does not exist or no active pickup matches.
     *
     * @return array{
     *     id: string,
     *     excursion_id: string,
     *     place_id: string,
     *     shift_id: ?string,
     *     supplier_id: ?string,
     *     pickup_time: string,
     *     location: string,
     *     instructions: ?string,
     *     active: bool,
     *     revision: int
     * }|null
     */
    public function pickup(string $operator, string $excursionId, string $lodgingId, ?string $shiftId, ?string $supplierId = null): ?array;
}
