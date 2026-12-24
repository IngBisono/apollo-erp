<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

use InvalidArgumentException;

final readonly class AssignmentInput
{
    public const KINDS = ['own', 'supplier'];

    private function __construct(
        public ?string $kind,
        public ?string $supplierId,
        public ?string $driverName,
        public ?string $vehicleLabel,
        public ?string $driverId = null,
        public ?string $vehicleId = null,
    ) {}

    public static function clear(): self
    {
        return new self(null, null, null, null);
    }

    /** Free text, kept while the current screen still sends it. No fleet rule can be checked on it. */
    public static function own(string $driverName, string $vehicleLabel): self
    {
        $driver = OperationText::normalizeVisibleLine($driverName, 80);
        $vehicle = OperationText::normalizeVisibleLine($vehicleLabel, 80);
        if ($driver === null || $vehicle === null) {
            throw new InvalidArgumentException('Own assignment requires driver and vehicle.');
        }

        return new self('own', null, $driver, $vehicle);
    }

    /** The names stay unknown until the server reads both resources: see withNames(). */
    public static function ownFleet(string $driverId, string $vehicleId): self
    {
        if (! OperationText::isId($driverId) || ! OperationText::isId($vehicleId)) {
            throw new InvalidArgumentException('Invalid driver or vehicle identifier.');
        }

        return new self('own', null, null, null, $driverId, $vehicleId);
    }

    /** Freezes the current names, which later edits of the driver or vehicle do not change. */
    public function withNames(string $driverName, string $vehicleLabel): self
    {
        return new self($this->kind, $this->supplierId, $driverName, $vehicleLabel, $this->driverId, $this->vehicleId);
    }

    public static function supplier(string $supplierId, ?string $driverName, ?string $vehicleLabel): self
    {
        if (! OperationText::isId($supplierId)) {
            throw new InvalidArgumentException('Invalid supplier identifier.');
        }
        $driver = $driverName === null ? null : OperationText::normalizeVisibleLine($driverName, 80);
        $vehicle = $vehicleLabel === null ? null : OperationText::normalizeVisibleLine($vehicleLabel, 80);

        return new self('supplier', $supplierId, $driver, $vehicle);
    }

    public function isClear(): bool
    {
        return $this->kind === null;
    }

    /**
     * Requested values, used as the operation intent. Fleet names are left out: renaming a driver between two
     * attempts of the same operation must not look like a different request.
     *
     * @return array<string, mixed>|null
     */
    public function toArray(): ?array
    {
        if ($this->kind === null) {
            return null;
        }
        if ($this->driverId !== null) {
            return ['kind' => 'own', 'driver_id' => $this->driverId, 'vehicle_id' => $this->vehicleId];
        }
        if ($this->kind === 'own') {
            return [
                'kind'          => 'own',
                'driver_name'   => $this->driverName,
                'vehicle_label' => $this->vehicleLabel,
            ];
        }

        return [
            'kind'          => 'supplier',
            'supplier_id'   => $this->supplierId,
            'driver_name'   => $this->driverName,
            'vehicle_label' => $this->vehicleLabel,
        ];
    }
}
