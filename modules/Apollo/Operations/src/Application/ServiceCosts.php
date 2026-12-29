<?php

declare(strict_types=1);

namespace Apollo\Operations\Application;

use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Operations\Contracts\SupplierServices;
use Apollo\Operations\Domain\OperationText;
use Apollo\Parties\Contracts\SupplierDirectory;
use DateTimeImmutable;
use InvalidArgumentException;

/** Costs of the services as Operations reads them. No other capability sees them, not even operations.view. */
final readonly class ServiceCosts
{
    public const MAX_DAYS = 92;

    private const COSTS = ['operations.costs'];

    public function __construct(
        private OperatorAccess $access,
        private ActorNames $actors,
        private OperationStore $missions,
        private ServiceCostStore $costs,
        private SupplierServices $services,
        private SupplierDirectory $suppliers,
    ) {}

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function list(string $from, string $to, ?string $supplierId, ?string $status, int $page): array
    {
        $actor = $this->access->authorizeAny(self::COSTS);
        if (! OperationText::isDate($from) || ! OperationText::isDate($to) || $from > $to
            || (new DateTimeImmutable($from))->diff(new DateTimeImmutable($to))->days >= self::MAX_DAYS) {
            throw new InvalidArgumentException('Invalid service cost period.');
        }
        $services = $this->services->inPeriod($actor->operatorId, $actor->branchId, $from, $to, $supplierId);
        if ($status !== null) {
            $services = array_values(array_filter($services, static fn (array $service): bool => $service['cost'] !== null && $service['cost']['status'] === $status));
        }
        $window = array_slice($services, ($page - 1) * Operations::PAGE_SIZE, Operations::PAGE_SIZE + 1);
        $data = array_slice($window, 0, Operations::PAGE_SIZE);

        return [
            'data'     => $this->named($actor->operatorId, $data),
            'page'     => $page,
            'has_more' => $page < Operations::MAX_PAGE && count($window) > Operations::PAGE_SIZE,
        ];
    }

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} Last entry first. */
    public function history(string $serviceId, int $page): array
    {
        $actor = $this->access->authorizeAny(self::COSTS);
        if (! OperationText::isId($serviceId) || $this->missions->findByServiceId($actor->operatorId, $actor->branchId, $serviceId) === null) {
            throw new OperationNotFound;
        }
        $result = $this->costs->history($actor->operatorId, $serviceId, $page);
        $names = $this->actors->lookup(array_values(array_unique(array_column($result['data'], 'actor_user_id'))));
        $result['data'] = $this->named($actor->operatorId, array_map(static function (array $entry) use ($names): array {
            $entry['actor_name'] = $names[$entry['actor_user_id']] ?? null;
            unset($entry['actor_user_id']);

            return $entry;
        }, $result['data']));

        return $result;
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
