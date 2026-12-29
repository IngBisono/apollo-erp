<?php

declare(strict_types=1);

namespace Apollo\Operations\Application;

use Apollo\Operations\Contracts\SupplierServices;
use Apollo\Operations\Domain\OperationText;
use Apollo\Operations\Domain\ServiceCost;
use InvalidArgumentException;

/** @phpstan-import-type SupplierService from SupplierServices */
final readonly class ResolveSupplierServices implements SupplierServices
{
    public function __construct(private OperationStore $missions, private ServiceCostStore $costs, private ServicePresenter $services) {}

    public function inPeriod(string $operator, ?string $branchId, string $from, string $to, ?string $supplierId = null): array
    {
        if (! OperationText::isDate($from) || ! OperationText::isDate($to) || $from > $to || ($supplierId !== null && ! OperationText::isId($supplierId))) {
            throw new InvalidArgumentException('Invalid supplier services period.');
        }

        return array_values(array_filter(
            $this->present($operator, $this->missions->suppliedBetween($operator, $branchId, $from, $to, $supplierId)),
            static fn (array $service): bool => $service['service_date'] >= $from && $service['service_date'] <= $to,
        ));
    }

    public function byIds(string $operator, ?string $branchId, array $serviceIds): array
    {
        if (array_filter($serviceIds, static fn (string $id): bool => ! OperationText::isId($id)) !== []) {
            throw new InvalidArgumentException('Invalid supplier service ids.');
        }

        return $this->present($operator, $this->missions->byServiceIds($operator, $branchId, $serviceIds));
    }

    /**
     * @param  list<array<string, mixed>>  $bundles
     * @return list<SupplierService>
     */
    private function present(string $operator, array $bundles): array
    {
        $costs = $this->costs->current($operator, array_map(static fn (array $bundle): string => $bundle['service']['id'], $bundles));
        $dated = static fn (array $bundle): bool => isset($costs[$bundle['service']['id']]['service_date']);
        // Only services without a dated cost, such as those assigned before costs existed, need their detail.
        $details = [];
        foreach ($this->services->withDetails($operator, null, array_values(array_filter($bundles, static fn (array $bundle): bool => ! $dated($bundle)))) as $item) {
            $details[$item['service']['id']] = $item['detail']['business_date'];
        }

        $services = [];
        foreach ($bundles as ['service' => $service, 'mission' => $mission]) {
            $cost = $costs[$service['id']] ?? null;
            $date = $cost['service_date'] ?? $details[$service['id']] ?? null;
            if ($date === null) {
                continue;
            }
            $supplierId = $mission['closed'] ? null : $mission['supplier_id'];
            $services[] = [
                'service_id'       => $service['id'],
                'type'             => $service['service_type'],
                'reservation_id'   => $service['reservation_id'],
                'route_id'         => $service['route_id'],
                'branch_id'        => $service['branch_id'],
                'supplier_id'      => $supplierId,
                'service_date'     => $date,
                'execution_status' => $mission['execution_status'],
                'withdrawn'        => $mission['closed'],
                'cost'             => $supplierId === null ? null : [
                    'status'        => $cost['status'] ?? ServiceCost::NONE,
                    'revision'      => $cost['revision'] ?? null,
                    'rate_id'       => $cost['rate_id'] ?? null,
                    'rate_revision' => $cost['rate_revision'] ?? null,
                    'currency'      => $cost['currency'] ?? null,
                    'amount'        => $cost['amount'] ?? null,
                    'committed_at'  => $cost['committed_at'] ?? null,
                ],
            ];
        }
        usort($services, static fn (array $one, array $other): int => [$one['service_date'], $one['service_id']] <=> [$other['service_date'], $other['service_id']]);

        return $services;
    }
}
