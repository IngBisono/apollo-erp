<?php

declare(strict_types=1);

namespace Apollo\Operations\Application;

use Apollo\Operations\Contracts\SupplierServices;
use Apollo\Operations\Domain\OperationText;
use InvalidArgumentException;

/** @phpstan-import-type SupplierService from SupplierServices */
final readonly class ResolveSupplierServices implements SupplierServices
{
    public function __construct(private OperationStore $missions, private ServicePresenter $services) {}

    public function inPeriod(string $operator, ?string $branchId, string $from, string $to, ?string $supplierId = null): array
    {
        if (! OperationText::isDate($from) || ! OperationText::isDate($to) || $from > $to || ($supplierId !== null && ! OperationText::isId($supplierId))) {
            throw new InvalidArgumentException('Invalid supplier services period.');
        }

        return $this->resolve($operator, $this->missions->supplierServicesInPeriod($operator, $branchId, $from, $to, $supplierId), $from, $to);
    }

    public function byIds(string $operator, ?string $branchId, array $serviceIds): array
    {
        if (array_filter($serviceIds, static fn (string $id): bool => ! OperationText::isId($id)) !== []) {
            throw new InvalidArgumentException('Invalid supplier service ids.');
        }

        return $this->resolve($operator, $this->missions->supplierServicesByIds($operator, $branchId, $serviceIds));
    }

    /**
     * @param  array{services: array<int, array<string, mixed>>, undated: array<int, array<string, mixed>>}  $collected
     * @return list<SupplierService>
     */
    private function resolve(string $operator, array $collected, ?string $from = null, ?string $to = null): array
    {
        ['services' => $services, 'undated' => $undated] = $collected;
        if ($undated !== []) {
            $dates = [];
            foreach ($this->services->withDetails($operator, null, array_values($undated)) as $item) {
                $dates[$item['service']['id']] = $item['detail']['business_date'];
            }
            foreach ($undated as $index => $meta) {
                $date = $dates[$meta['service']['id']] ?? null;
                if ($date === null) {
                    unset($services[$index]);
                } else {
                    $services[$index]['service_date'] = $date;
                }
            }
        }
        if ($from !== null && $to !== null) {
            foreach ($services as $index => $service) {
                if ($service['service_date'] < $from || $service['service_date'] > $to) {
                    unset($services[$index]);
                }
            }
        }
        $services = array_values($services);
        usort($services, static fn (array $one, array $other): int => [$one['service_date'], $one['service_id']] <=> [$other['service_date'], $other['service_id']]);

        return $services;
    }
}
