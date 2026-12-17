<?php

declare(strict_types=1);

namespace Apollo\Excursions\Domain;

use InvalidArgumentException;

final readonly class PickupInput
{
    public string $pickupTime;

    public string $location;

    public ?string $instructions;

    public function __construct(
        public string $placeId,
        public ?string $shiftId,
        public ?string $supplierId,
        string $pickupTime,
        string $location,
        ?string $instructions,
        public bool $active,
    ) {
        if (! ExcursionText::isId($placeId)) {
            throw new InvalidArgumentException('Invalid pickup place identifier.');
        }
        if ($shiftId !== null && ! ExcursionText::isId($shiftId)) {
            throw new InvalidArgumentException('Invalid pickup shift identifier.');
        }
        if ($supplierId !== null && ! ExcursionText::isId($supplierId)) {
            throw new InvalidArgumentException('Invalid pickup supplier identifier.');
        }
        if (! ExcursionText::isTime($pickupTime)) {
            throw new InvalidArgumentException('Invalid pickup time.');
        }

        $this->pickupTime = $pickupTime;
        $this->location = ExcursionText::normalizeVisibleLine($location, 160);
        $this->instructions = ExcursionText::normalizeOptionalMultiline($instructions, 500);
    }

    /** @return array<string, mixed> */
    public function fingerprintData(): array
    {
        return [
            'place_id'     => $this->placeId,
            'shift_id'     => $this->shiftId,
            'supplier_id'  => $this->supplierId,
            'pickup_time'  => $this->pickupTime,
            'location'     => $this->location,
            'instructions' => $this->instructions,
            'active'       => $this->active,
        ];
    }
}
