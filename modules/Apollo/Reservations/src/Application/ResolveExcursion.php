<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Excursions\Contracts\ExcursionDirectory;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Parties\Contracts\SupplierDirectory;
use Apollo\Parties\Contracts\SupplierRead;
use Apollo\Reservations\Domain\ExcursionPickup;
use Apollo\Reservations\Domain\ExcursionReservationInput;
use Apollo\Reservations\Domain\ReservationHeaderInput;

final readonly class ResolveExcursion
{
    public function __construct(
        private ExcursionDirectory $excursions,
        private CatalogDirectory $catalog,
        private SupplierDirectory $suppliers,
        private SupplierRead $supplierRead,
    ) {}

    /**
     * @param  array<string, mixed>|null  $before
     * @param  bool  $asNew  Revalidates every selection even when it matches the stored reservation.
     * @return array<string, mixed>
     */
    public function resolve(string $operator, ExcursionReservationInput $input, ReservationHeaderInput $header, ?array $before, bool $asNew = false): array
    {
        $stored = $before['excursion'] ?? null;
        $existing = $asNew ? null : $stored;
        $excursionChanged = $input->excursionId !== ($existing['excursion_id'] ?? null);
        $shiftChanged = $input->shiftId !== ($existing['shift_id'] ?? null);
        $dateChanged = $input->serviceDate !== ($existing['service_date'] ?? null);
        $lodgingChanged = $input->lodgingId !== ($existing['lodging_id'] ?? null);
        $supplier = $input->hasSupplier ? $input->supplierId : ($stored['supplier_id'] ?? null);
        $supplierChanged = $supplier !== ($existing['supplier_id'] ?? null);
        if ($input->hasSupplier && ! $this->supplierRead->allowed()) {
            throw new AccessDenied;
        }

        $excursionName = $existing['excursion_name'] ?? null;
        $shiftName = $existing['shift_name'] ?? null;
        $shiftTime = $existing['shift_time'] ?? null;
        if ($excursionChanged || $shiftChanged || $dateChanged
            || $header->adults !== $before['adults'] || $header->children !== $before['children'] || $header->infants !== $before['infants']) {
            $availability = $this->excursions->availability(
                $operator, $input->excursionId, $input->serviceDate, $header->adults, $header->children, $header->infants,
            );
            if ($availability === null || ! $availability['available']) {
                throw new ReservationConflict('excursion_unavailable');
            }
            $shift = array_column($availability['shifts'], null, 'id')[$input->shiftId] ?? null;
            if ($shift === null) {
                throw new ReservationFieldInvalid('excursion.shift_id');
            }
            if ($excursionChanged) {
                $excursionName = $availability['excursion_name'];
            }
            if ($excursionChanged || $shiftChanged) {
                $shiftName = $shift['name'];
                $shiftTime = $shift['departure_time'];
            }
        }

        if ($input->lodgingId !== null && ($lodgingChanged || $dateChanged)) {
            $lodging = $this->catalog->placeOn($operator, $input->lodgingId, $input->serviceDate);
            if ($lodging === null || $lodging['type'] !== 'lodging' || ($lodgingChanged && ! $lodging['active'])) {
                throw new ReservationFieldInvalid('excursion.lodging_id');
            }
        }
        if ($supplier !== null && ($supplierChanged || $excursionChanged)) {
            $record = $this->suppliers->supplier($operator, $supplier);
            if ($record === null || ! $record['available'] || ! in_array('excursion', $record['services'], true)
                || ! $this->excursions->hasSupplier($operator, $input->excursionId, $supplier)) {
                throw new ReservationFieldInvalid('excursion.supplier_id');
            }
        }

        return [
            'excursion_id'   => $input->excursionId,
            'excursion_name' => $excursionName,
            'service_date'   => $input->serviceDate,
            'shift_id'       => $input->shiftId,
            'shift_name'     => $shiftName,
            'shift_time'     => $shiftTime,
            'lodging_id'     => $input->lodgingId,
            'supplier_id'    => $supplier,
            'details'        => $input->details,
            'pickup'         => $this->resolvePickup($operator, $input, $supplier, $existing['pickup'] ?? null,
                $excursionChanged || $lodgingChanged || $shiftChanged || $supplierChanged),
        ];
    }

    /** @param array<string, mixed>|null $before @return array<string, mixed> */
    private function resolvePickup(string $operator, ExcursionReservationInput $input, ?string $supplier, ?array $before, bool $contextChanged): array
    {
        $resolveConfigured = $contextChanged || $before === null;
        $configured = $resolveConfigured && $input->lodgingId !== null
            ? $this->excursions->pickup($operator, $input->excursionId, $input->lodgingId, $input->shiftId, $supplier)
            : null;
        $configuredTime = $resolveConfigured ? ($configured['pickup_time'] ?? null) : $before['configured_time'];
        $configuredLocation = $resolveConfigured ? ($configured['location'] ?? null) : $before['configured_location'];
        $configurationId = $resolveConfigured ? ($configured['id'] ?? null) : $before['configuration_id'];

        $time = $input->pickupTime ?? $configuredTime;
        $location = $input->pickupLocation ?? $configuredLocation;

        return [
            'time'                   => $time,
            'location'               => $location,
            'configured_time'        => $configuredTime,
            'configured_location'    => $configuredLocation,
            'instructions'           => $resolveConfigured ? ($configured['instructions'] ?? null) : $before['instructions'],
            'configuration_id'       => $configurationId,
            'configuration_revision' => $resolveConfigured ? ($configured['revision'] ?? null) : $before['configuration_revision'],
            'time_overridden'        => $input->pickupTime !== null,
            'location_overridden'    => $input->pickupLocation !== null,
            'pending'                => ExcursionPickup::isPending($time, $location),
        ];
    }
}
