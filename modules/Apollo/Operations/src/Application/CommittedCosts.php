<?php

declare(strict_types=1);

namespace Apollo\Operations\Application;

use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Operations\Domain\ServiceCost;
use Apollo\Operations\Domain\UnplannedServiceProjection;
use Apollo\Rates\Contracts\SupplierCosts;
use Apollo\Rates\Contracts\SupplierExcursionSearch;
use Apollo\Rates\Contracts\SupplierTransferSearch;

/**
 * Keeps the committed cost of a service in step with its mission. It runs in the transaction that changed the mission
 * and after that change, so the cost and the assignment are recorded together or not at all. Nothing here blocks an
 * assignment: without an agreed rate, the entry says so.
 */
final readonly class CommittedCosts
{
    public function __construct(
        private OperationStore $missions,
        private ServiceCostStore $costs,
        private ServicePresenter $services,
        private CatalogDirectory $catalog,
        private SupplierCosts $rates,
    ) {}

    /** @param bool $assigned Whether somebody has just assigned the supplier, instead of the service having changed. */
    public function follow(string $operator, string $missionId, bool $assigned = false): void
    {
        ['service' => $service, 'mission' => $mission] = $this->missions->findByMissionId($operator, null, $missionId) ?? throw new OperationNotFound;
        $last = $this->costs->current($operator, [$service['id']])[$service['id']] ?? null;
        $supplierId = $mission['closed'] ? null : $mission['supplier_id'];
        $basis = $supplierId === null ? null : $this->basis($operator, $service, $mission);
        if (ServiceCost::stands($last, $supplierId, $basis, $assigned)) {
            return;
        }

        $entry = $supplierId === null || $basis === null
            ? ServiceCost::released()
            : ServiceCost::entry($supplierId, $basis, $this->agreed($operator, $supplierId, $service['service_type'], $basis));
        if (! ServiceCost::repeats($last, $entry)) {
            $this->costs->append($operator, $service['id'], ($last['revision'] ?? 0) + 1, $mission['id'], $mission['revision'], $entry);
        }
    }

    /**
     * @param  array<string, mixed>  $service
     * @param  array<string, mixed>  $mission
     * @return array<string, mixed>
     */
    public function basis(string $operator, array $service, array $mission): array
    {
        // Once an unplanned service starts, what was declared is what the supplier performs.
        $detail = $service['unplanned'] !== null && $mission['execution_status'] !== 'pending'
            ? UnplannedServiceProjection::detail($service['unplanned'])
            : $this->services->detail($operator, null, $service);

        return ServiceCost::basis($service['service_type'], $detail);
    }

    /**
     * @param  array<string, mixed>  $basis
     * @return array{status: string, rates: list<array<string, mixed>>}
     */
    private function agreed(string $operator, string $supplierId, string $serviceType, array $basis): array
    {
        $passengers = [$basis['adults'], $basis['children'], $basis['infants']];
        if ($serviceType === 'excursion') {
            return $this->rates->excursion($operator, new SupplierExcursionSearch(
                $supplierId, $basis['excursion_id'], $basis['shift_id'], $basis['date'], ...$passengers));
        }

        // Rates join a port with a zone: any other route has no agreed rate to look for.
        [$portId, $lodgingId] = match ($basis['kind']) {
            'arrival'   => [$basis['origin_id'], $basis['destination_id']],
            'departure' => [$basis['destination_id'], $basis['origin_id']],
            default     => [null, null],
        };
        $zoneId = $lodgingId === null ? null : ($this->catalog->placeOn($operator, $lodgingId, $basis['date'])['zone_id'] ?? null);

        return $portId === null || $zoneId === null
            ? ['status' => ServiceCost::NONE, 'rates' => []]
            : $this->rates->transfer($operator, new SupplierTransferSearch(
                $supplierId, $portId, $zoneId, $basis['date'], $basis['mode'], ...$passengers, direction: $basis['kind']));
    }
}
