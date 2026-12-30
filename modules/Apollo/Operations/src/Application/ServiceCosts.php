<?php

declare(strict_types=1);

namespace Apollo\Operations\Application;

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Operations\Domain\OperationClock;
use Apollo\Operations\Domain\OperationText;
use Apollo\Operations\Domain\ServiceCost;
use Apollo\Parties\Contracts\SupplierDirectory;
use DateTimeImmutable;
use DateTimeZone;
use InvalidArgumentException;

/** Costs of the services as Operations reads and settles them by hand. No other capability sees them, not even operations.view. */
final readonly class ServiceCosts
{
    public const MAX_DAYS = 92;

    private const COSTS = ['operations.costs'];

    public function __construct(
        private OperatorAccess $access,
        private ActorNames $actors,
        private OperationStore $missions,
        private ServiceCostStore $costs,
        private ServicePresenter $presenter,
        private SupplierDirectory $suppliers,
        private CommittedCosts $committed,
        private UnplannedServiceStore $locks,
        private OperationClock $clock,
    ) {}

    /**
     * Only the services of the returned page are named.
     *
     * @param  list<string>  $statuses
     * @return array{data: list<array<string, mixed>>, page: int, has_more: bool}
     */
    public function list(string $from, string $to, ?string $supplierId, array $statuses, int $page): array
    {
        $actor = $this->access->authorizeAny(self::COSTS);
        if (! OperationText::isDate($from) || ! OperationText::isDate($to) || $from > $to
            || (new DateTimeImmutable($from))->diff(new DateTimeImmutable($to))->days >= self::MAX_DAYS
            || ($supplierId !== null && ! OperationText::isId($supplierId))
            || $page < 1) {
            throw new InvalidArgumentException('Invalid service cost period.');
        }

        $legacy = $this->uncostedInPeriod($actor->operatorId, $actor->branchId, $from, $to, $supplierId, in_array(ServiceCost::NONE, $statuses, true));
        $offset = ($page - 1) * Operations::PAGE_SIZE;
        if ($legacy === []) {
            $window = $this->missions->datedServiceCosts($actor->operatorId, $actor->branchId, $from, $to, $supplierId, $statuses, $offset, Operations::PAGE_SIZE + 1);
        } else {
            $dated = $this->missions->datedServiceCosts($actor->operatorId, $actor->branchId, $from, $to, $supplierId, $statuses, 0, $page * Operations::PAGE_SIZE + 1);
            $merged = [...$dated, ...$legacy];
            usort($merged, static fn (array $one, array $other): int => [$one['service_date'], $one['service_id']] <=> [$other['service_date'], $other['service_id']]);
            $window = array_slice($merged, $offset, Operations::PAGE_SIZE + 1);
        }

        $data = array_slice($window, 0, Operations::PAGE_SIZE);
        if ($data !== []) {
            $labels = $this->presenter->labels($actor->operatorId, $this->missions->byServiceIds($actor->operatorId, $actor->branchId, array_column($data, 'service_id')));
            $data = array_map(static fn (array $service): array => [...$service, ...($labels[$service['service_id']] ?? ServicePresenter::UNLABELLED)], $data);
        }

        return [
            'data'     => $this->named($actor->operatorId, $data),
            'page'     => $page,
            'has_more' => $page < Operations::MAX_PAGE && count($window) > Operations::PAGE_SIZE,
        ];
    }

    /** @return list<array<string, mixed>> */
    private function uncostedInPeriod(string $operator, ?string $branchId, string $from, string $to, ?string $supplierId, bool $active): array
    {
        ['services' => $services, 'undated' => $undated] = $this->missions->uncostedSupplierServices($operator, $branchId, $supplierId, $active);
        if ($undated === []) {
            return [];
        }

        $dates = [];
        foreach ($this->presenter->withDetails($operator, null, array_values($undated)) as $item) {
            $dates[$item['service']['id']] = $item['detail']['business_date'];
        }

        $result = [];
        foreach ($services as $service) {
            $date = $dates[$service['service_id']] ?? null;
            if ($date !== null && $date >= $from && $date <= $to) {
                $service['service_date'] = $date;
                $result[] = $service;
            }
        }

        return $result;
    }

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} Last entry first. */
    public function history(string $serviceId, int $page): array
    {
        $actor = $this->access->authorizeAny(self::COSTS);
        if (! OperationText::isId($serviceId) || $this->missions->findByServiceId($actor->operatorId, $actor->branchId, $serviceId) === null) {
            throw new OperationNotFound;
        }
        $result = $this->costs->history($actor->operatorId, $serviceId, $page);
        $result['data'] = $this->signed($actor->operatorId, $result['data']);

        return $result;
    }

    /**
     * Rates among which the cost of a service can be chosen, and the revision that the choice has to expect.
     *
     * @return array{revision: int, rates: list<array<string, mixed>>}
     */
    public function options(string $serviceId): array
    {
        $actor = $this->access->authorizeAny(self::COSTS);
        $bundle = $this->owed($actor->operatorId, $actor->branchId, $serviceId);

        return [
            'revision' => $this->costs->current($actor->operatorId, [$serviceId])[$serviceId]['revision'] ?? 0,
            'rates'    => ServiceCost::options($this->committed->applicable($actor->operatorId, $bundle['service'], $bundle['mission'])['rates']),
        ];
    }

    /**
     * Commits one of the rates that fit the service, whatever its operational status. It changes neither the assignment
     * nor that status. Replacing a cost that already has an amount needs a reason.
     *
     * @return array<string, mixed> The recorded entry, reused when the same choice is still in force.
     */
    public function choose(string $serviceId, string $operationId, int $expectedRevision, string $rateId, ?string $reason): array
    {
        if (! OperationText::isId($operationId) || ! OperationText::isId($rateId) || $expectedRevision < 0) {
            throw new InvalidArgumentException('Invalid cost choice.');
        }
        $actor = $this->access->authorizeAny(self::COSTS);
        $operator = $actor->operatorId;
        $fingerprint = hash('sha256', json_encode([
            'action' => 'choose_cost', 'service_id' => $serviceId, 'expected_revision' => $expectedRevision, 'rate_id' => $rateId, 'reason' => $reason,
        ], JSON_THROW_ON_ERROR));

        $entry = $this->missions->atomic($operator, $operationId, function () use ($actor, $operator, $serviceId, $operationId, $expectedRevision, $rateId, $reason, $fingerprint): array {
            $current = $this->access->authorizeAny(self::COSTS);
            if ($actor != $current) {
                throw new AccessDenied;
            }
            if (! OperationText::isId($serviceId) || $this->missions->findByServiceId($operator, $actor->branchId, $serviceId) === null) {
                throw new OperationNotFound;
            }
            $previous = $this->missions->previous($operator, $operationId);
            if ($previous !== null) {
                if ($previous['actor_user_id'] !== $actor->userId || $previous['actor_membership_id'] !== $actor->membershipId
                    || ! hash_equals($previous['fingerprint'], $fingerprint)) {
                    throw new OperationConflict;
                }

                return $this->costs->recorded($operator, $serviceId, $operationId) ?? throw new OperationConflict;
            }

            $this->locks->lockMission($operator, $serviceId);
            ['service' => $service, 'mission' => $mission] = $this->owed($operator, $actor->branchId, $serviceId);
            $last = $this->costs->current($operator, [$serviceId])[$serviceId] ?? null;
            if (($last['revision'] ?? 0) !== $expectedRevision) {
                throw new OperationConflict;
            }
            ['basis' => $basis, 'rates' => $rates] = $this->committed->applicable($operator, $service, $mission);
            $chosen = array_values(array_filter($rates, static fn (array $rate): bool => $rate['id'] === $rateId));
            if ($chosen === []) {
                throw new InvalidArgumentException('The rate does not belong to this supplier and service.');
            }
            $entry = ServiceCost::entry($mission['supplier_id'], $basis, ['status' => ServiceCost::AGREED, 'rates' => $chosen]);
            // Confirming an automatic rate for the first time is itself a decision.
            if (isset($last['choice_revision']) && ServiceCost::repeats($last, $entry)) {
                $this->costs->recordRepeat($actor, $operationId, $serviceId, $expectedRevision, $fingerprint);

                return $this->costs->recorded($operator, $serviceId, $operationId) ?? throw new OperationConflict;
            }
            if (($last['status'] ?? null) === ServiceCost::AGREED && $reason === null) {
                throw new InvalidArgumentException('Replacing a committed cost needs a reason.');
            }
            $this->committed->record($operator, $service, $mission, $last, $entry, [
                'operation_id'        => $operationId,
                'actor_user_id'       => $actor->userId,
                'actor_membership_id' => $actor->membershipId,
                'committed_at'        => $this->clock->now()->setTimezone(new DateTimeZone('UTC'))->format('c'),
                'fingerprint'         => $fingerprint,
                'reason'              => $reason,
            ]);

            return $this->costs->recorded($operator, $serviceId, $operationId) ?? throw new OperationConflict;
        });

        return $this->signed($operator, [$entry])[0];
    }

    /**
     * A service that a supplier performs or has performed.
     *
     * @return array<string, mixed>
     */
    private function owed(string $operator, ?string $branchId, string $serviceId): array
    {
        $bundle = (OperationText::isId($serviceId) ? $this->missions->findByServiceId($operator, $branchId, $serviceId) : null) ?? throw new OperationNotFound;
        if ($bundle['mission']['closed'] || $bundle['mission']['supplier_id'] === null) {
            throw new OperationConflict('invalid_transition');
        }

        return $bundle;
    }

    /**
     * @param  list<array<string, mixed>>  $entries
     * @return list<array<string, mixed>>
     */
    private function signed(string $operator, array $entries): array
    {
        $names = $this->actors->lookup(array_values(array_unique(array_column($entries, 'actor_user_id'))));

        return $this->named($operator, array_map(static function (array $entry) use ($names): array {
            $entry['actor_name'] = $names[$entry['actor_user_id']] ?? null;
            unset($entry['actor_user_id']);

            return $entry;
        }, $entries));
    }

    /**
     * @param  list<array<string, mixed>>  $rows
     * @return list<array<string, mixed>>
     */
    private function named(string $operator, array $rows): array
    {
        $ids = array_values(array_unique(array_filter(array_column($rows, 'supplier_id'))));
        $names = $ids === [] ? [] : $this->suppliers->supplierNames($operator, $ids);

        return array_map(static fn (array $row): array => [...$row, 'supplier_name' => $names[$row['supplier_id'] ?? ''] ?? null], $rows);
    }
}
