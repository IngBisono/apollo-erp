<?php

declare(strict_types=1);

namespace Apollo\Parties\Contracts;

interface SupplierDirectory
{
    /** @return array{name: ?string, available: bool, services: list<string>}|null */
    public function supplier(string $operator, string $supplierId): ?array;

    /** @return list<array{id: string, name: string}> */
    public function transportSuppliers(string $operator): array;

    /** @return list<array{id: string, name: string}> */
    public function suppliersForService(string $operator, string $service): array;

    /**
     * @param  list<string>  $ids
     * @return array<string, ?string>
     */
    public function supplierNames(string $operator, array $ids): array;
}
