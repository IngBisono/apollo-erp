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
    ) {}

    public static function clear(): self
    {
        return new self(null, null, null, null);
    }

    /**
     * Extension point (#29): free-text driverName/vehicleLabel will later accept/link catalog IDs.
     */
    public static function own(string $driverName, string $vehicleLabel): self
    {
        $driver = OperationText::normalizeVisibleLine($driverName, 80);
        $vehicle = OperationText::normalizeVisibleLine($vehicleLabel, 80);
        if ($driver === null || $vehicle === null) {
            throw new InvalidArgumentException('Own assignment requires driver and vehicle.');
        }

        return new self('own', null, $driver, $vehicle);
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

    /** @return array<string, mixed>|null */
    public function toArray(): ?array
    {
        if ($this->kind === null) {
            return null;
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
