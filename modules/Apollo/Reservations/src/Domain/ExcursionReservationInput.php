<?php

declare(strict_types=1);

namespace Apollo\Reservations\Domain;

use InvalidArgumentException;

final readonly class ExcursionReservationInput
{
    public const TIME_PATTERN = '/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/D';

    public RateChoice $rateChoice;

    public function __construct(
        public string $excursionId,
        public string $serviceDate,
        public string $shiftId,
        public ?string $lodgingId,
        public ?string $supplierId,
        public bool $hasSupplier,
        public ?string $pickupTime,
        public ?string $pickupLocation,
        public ?string $details,
        ?RateChoice $rateChoice = null,
        public ?string $supplierReason = null,
    ) {
        if (! ReservationText::isId($excursionId) || ! ReservationText::isDate($serviceDate)
            || ! ReservationText::isId($shiftId)
            || ($lodgingId !== null && ! ReservationText::isId($lodgingId))
            || ($supplierId !== null && (! $hasSupplier || ! ReservationText::isId($supplierId)))
            || ($supplierReason !== null && ($supplierId === null || ! ReservationText::isMultilineText($supplierReason, 500)))
            || ($pickupTime !== null && preg_match(self::TIME_PATTERN, $pickupTime) !== 1)
            || ($pickupLocation !== null && ! ReservationText::isVisibleLine($pickupLocation, 200))
            || ($details !== null && ! ReservationText::isMultilineText($details, 2000))) {
            throw new InvalidArgumentException('Invalid excursion reservation.');
        }
        $this->rateChoice = $rateChoice ?? RateChoice::pending();
    }

    /** @return array<string, mixed> */
    public function fingerprintData(): array
    {
        $data = get_object_vars($this);
        unset($data['rateChoice']);
        if ($this->supplierReason === null) {
            unset($data['supplierReason']);
        }

        // Operations recorded before excursions had rates were always pending and must still replay.
        return $this->rateChoice->choice === 'pending' ? $data : [...$data, 'rate' => $this->rateChoice->fingerprintData()];
    }
}
