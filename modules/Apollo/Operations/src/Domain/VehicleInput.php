<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

use InvalidArgumentException;

final readonly class VehicleInput implements FleetInput
{
    public string $name;

    public ?string $plate;

    public string $vehicleType;

    /** @var list<array{starts_at: string, ends_at: string, reason: string}> */
    public array $unavailability;

    /** @param list<array{starts_at: string, ends_at: string, reason: string}> $unavailability */
    public function __construct(
        string $name,
        ?string $plate,
        string $vehicleType,
        public int $passengerCapacity,
        public ?int $luggageCapacity,
        public bool $active,
        array $unavailability,
    ) {
        $this->name = (string) OperationText::normalizeVisibleLine($name, 80);
        $this->plate = OperationText::normalizeVisibleLine($plate, 20);
        $this->vehicleType = (string) OperationText::normalizeVisibleLine($vehicleType, 80);
        if ($passengerCapacity < 1 || $passengerCapacity > 999
            || ($luggageCapacity !== null && ($luggageCapacity < 0 || $luggageCapacity > 999))) {
            throw new InvalidArgumentException('Invalid vehicle capacity.');
        }
        $this->unavailability = FleetText::normalizePeriods($unavailability);
    }

    public function kind(): FleetKind
    {
        return FleetKind::Vehicle;
    }

    public function toArray(): array
    {
        return [
            'name'               => $this->name,
            'plate'              => $this->plate,
            'vehicle_type'       => $this->vehicleType,
            'passenger_capacity' => $this->passengerCapacity,
            'luggage_capacity'   => $this->luggageCapacity,
            'active'             => $this->active,
            'unavailability'     => $this->unavailability,
        ];
    }
}
