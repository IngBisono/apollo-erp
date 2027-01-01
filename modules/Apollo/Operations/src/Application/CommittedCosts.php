<?php

declare(strict_types=1);

namespace Apollo\Operations\Application;

use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Operations\Domain\OperationText;
use Apollo\Operations\Domain\ServiceCost;
use Apollo\Operations\Domain\UnplannedServiceProjection;
use Apollo\Rates\Contracts\SupplierCosts;
use Apollo\Rates\Contracts\SupplierExcursionSearch;
use Apollo\Rates\Contracts\SupplierTransferSearch;

/**
 * Keeps the committed cost of a service in step with its mission. It runs in the transaction that changed the mission
 * and after that change, so the cost and the assignment are recorded together or not at all.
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

    /**
     * @param  bool  $assigned  A person chose a new supplier for this mission.
     * @param  bool  $recheck  Assigning the same supplier again can pick up a newly agreed rate.
     * @param  ?array{operation_id: string, actor_user_id: int, actor_membership_id: string, committed_at: string}  $author  Whoever changed the service without changing its mission.
     */
    public function follow(string $operator, string $missionId, bool $assigned = false, ?array $author = null, ?string $assignmentReason = null, bool $recheck = false): void
    {
        ['service' => $service, 'mission' => $mission] = $this->missions->findByMissionId($operator, null, $missionId) ?? throw new OperationNotFound;
        $last = $this->costs->current($operator, [$service['id']])[$service['id']] ?? null;
        $supplierId = $mission['closed'] ? null : $mission['supplier_id'];
        $basis = $supplierId === null ? null : $this->basis($operator, $service, $mission);
        if (ServiceCost::stands($last, $supplierId, $basis, $assigned || $recheck)) {
            return;
        }

        $entry = $supplierId === null || $basis === null
            ? ServiceCost::released()
            : ServiceCost::entry($supplierId, $basis, $this->agreed($operator, $supplierId, $service['service_type'], $basis), $last);
        if ($assigned && $entry['status'] === ServiceCost::NONE) {
            $entry['unrated_reason'] = self::unratedReason($assignmentReason);
        }
        if (! ServiceCost::repeats($last, $entry)) {
            $this->record($operator, $service, $mission, $last, $entry, $author);
        }
    }

    public static function unratedReason(?string $reason): string
    {
        return OperationText::normalizeOptionalReason($reason) ?? throw new OperationConflict('supplier_rate_reason_required');
    }

    /**
     * @param  array<string, mixed>  $service
     * @param  array<string, mixed>  $mission
     */
    public function lacksRate(string $operator, string $supplierId, array $service, array $mission): bool
    {
        $basis = $this->basis($operator, $service, $mission);

        return $this->agreed($operator, $supplierId, $service['service_type'], $basis)['status'] === ServiceCost::NONE;
    }

    /**
     * Rates of the supplier that fit the service as it is now.
     *
     * @param  array<string, mixed>  $service
     * @param  array<string, mixed>  $mission
     * @return array{basis: array<string, mixed>, rates: list<array<string, mixed>>}
     */
    public function applicable(string $operator, array $service, array $mission): array
    {
        $basis = $this->basis($operator, $service, $mission);

        return ['basis' => $basis, 'rates' => $this->agreed($operator, $mission['supplier_id'], $service['service_type'], $basis)['rates']];
    }

    /**
     * The only way into the history: when Finance settles costs, a settled one has to be refused here.
     *
     * @param  array<string, mixed>  $service
     * @param  array<string, mixed>  $mission
     * @param  array<string, mixed>|null  $last
     * @param  array<string, mixed>  $entry
     * @param  ?array{operation_id: string, actor_user_id: int, actor_membership_id: string, committed_at: string, fingerprint?: string, reason?: ?string}  $author
     */
    public function record(string $operator, array $service, array $mission, ?array $last, array $entry, ?array $author): void
    {
        $this->costs->append($operator, $service['id'], ($last['revision'] ?? 0) + 1, $mission['id'], $mission['revision'], $entry, $author);
    }

    /**
     * @param  array<string, mixed>  $service
     * @param  array<string, mixed>  $mission
     * @return array<string, mixed>
     */
    private function basis(string $operator, array $service, array $mission): array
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
                $supplierId, $basis['excursion_id'], $basis['shift_id'], $basis['date'], ...$passengers,
                units: $basis['units']['count'] ?? null, unitName: $basis['units']['name'] ?? null));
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
