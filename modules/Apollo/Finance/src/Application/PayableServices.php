<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\ServicePeriod;
use Apollo\Finance\Domain\SupplierInvoiceDraft;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Operations\Contracts\SupplierServices;
use Apollo\Parties\Contracts\SupplierDirectory;
use Apollo\Reservations\Contracts\BillableServices;

/**
 * What the suppliers did and nobody has invoiced yet, and what Operations changed after an invoice took it. Costs are
 * only read, through the contract of Operations.
 *
 * @phpstan-import-type SupplierService from SupplierServices
 */
final readonly class PayableServices
{
    public function __construct(
        private FinanceOperations $operations,
        private SupplierServices $services,
        private SupplierInvoiceStore $invoices,
        private SupplierDirectory $suppliers,
        private BillableServices $reservations,
    ) {}

    /** @param array{supplier_id?: string, branch_id?: string, currency?: string, execution_status?: string} $filters */
    public function pending(ServicePeriod $period, array $filters, int $page): array
    {
        $actor = $this->operations->reader();
        $branch = $filters['branch_id'] ?? null;
        if ($actor->branchId !== null && $branch !== null && $branch !== $actor->branchId) {
            throw new AccessDenied;
        }
        $services = $this->services->inPeriod($actor->operatorId, $actor->branchId ?? $branch, $period->from->value, $period->to->value, $filters['supplier_id'] ?? null);
        $executionStatus = $filters['execution_status'] ?? 'completed';
        $currency = $filters['currency'] ?? null;
        $ids = [];
        foreach ($services as $index => $service) {
            if (! SupplierInvoiceDraft::isPerformed($service)
                || $service['execution_status'] !== $executionStatus
                // A pending rule may already have a currency, but it still needs Operations to agree a cost.
                || ($currency !== null && $service['cost']['status'] === 'agreed' && $service['cost']['currency'] !== $currency)) {
                unset($services[$index]);
            } else {
                $ids[] = $service['service_id'];
            }
        }
        $invoiced = $ids === [] ? [] : array_flip($this->invoices->invoiced($actor->operatorId, $ids));
        unset($ids);
        $pending = [];
        foreach ($services as $index => $service) {
            unset($services[$index]);
            if (! isset($invoiced[$service['service_id']])) {
                $pending[] = $service;
            }
        }
        unset($services, $invoiced);
        $result = self::page($pending, $page);
        unset($pending);
        $names = $this->suppliers->supplierNames($actor->operatorId, array_values(array_unique(array_column($result['data'], 'supplier_id'))));
        $result['data'] = array_map(static fn (array $service): array => [
            ...array_intersect_key($service, array_flip(['service_id', 'type', 'reservation_id', 'reservation_code', 'branch_id', 'service_date', 'description', 'execution_status'])),
            'supplier'       => ['id' => $service['supplier_id'], 'name' => $names[$service['supplier_id']] ?? null],
            'currency'       => $service['cost']['currency'], 'committed_amount' => $service['cost']['amount'], 'cost_revision' => $service['cost']['revision'],
            'unrated_reason' => $service['cost']['unrated_reason'] ?? null,
            'reason'         => SupplierInvoiceDraft::obstacle($service),
        ], $this->described($actor->operatorId, $result['data']));

        return $result;
    }

    /** Services in an invoice that Operations sees differently today. The invoice stays as it is. */
    public function exceptions(ServicePeriod $period, ?string $supplierId, int $page): array
    {
        $actor = $this->operations->reader();
        $lines = $this->invoices->linesBetween($actor->operatorId, $actor->branchId, $period, $supplierId);
        $current = $this->current($actor->operatorId, $actor->branchId, $lines);
        $exceptions = [];
        foreach ($lines as $index => $line) {
            unset($lines[$index]);
            $service = $current[$line['service_id']] ?? null;
            $differences = self::differences($line, $service);
            if ($differences !== []) {
                $exceptions[] = [
                    ...array_intersect_key($line, array_flip(['invoice_id', 'number', 'service_id', 'type', 'reservation_id', 'reservation_code', 'description'])),
                    'supplier'    => ['id' => $line['supplier_id'], 'name' => $line['supplier_name']],
                    'differences' => $differences,
                    'invoiced'    => ['supplier_id' => $line['supplier_id'], 'service_date' => $line['service_date'], 'execution_status' => $line['no_show'] ? 'no_show' : 'completed',
                        'currency'                  => $line['currency'], 'committed_amount' => $line['committed_amount']],
                    'current' => $service === null ? null : ['supplier_id' => $service['supplier_id'], 'service_date' => $service['service_date'], 'execution_status' => $service['execution_status'],
                        'currency'                                         => $service['cost']['currency'] ?? null, 'committed_amount' => $service['cost']['amount'] ?? null],
                ];
            }
        }
        unset($lines, $current);

        return self::page($exceptions, $page);
    }

    /**
     * The chosen services as they are now, by date.
     *
     * @param  list<string>  $serviceIds
     * @return list<SupplierService>
     *
     * @throws FinanceNotFound when one does not exist in the operator and branch of the actor
     */
    public function chosen(string $operator, ?string $branchId, array $serviceIds): array
    {
        $services = $this->services->byIds($operator, $branchId, $serviceIds);

        return count($services) === count($serviceIds) ? $services : throw new FinanceNotFound;
    }

    /**
     * Adds how people call each service: the code of its reservation and what it was. A go-show has neither.
     *
     * @param  list<array<string, mixed>>  $services
     * @return list<array<string, mixed>>
     */
    public function described(string $operator, array $services): array
    {
        // Reservations knows a transfer by its route and an excursion by its reservation.
        $key = static fn (array $service): ?string => $service['route_id'] ?? $service['reservation_id'];
        $sold = array_column($this->reservations->byIds($operator, null, array_values(array_unique(array_filter(array_map($key, $services))))), null, 'service_id');

        return array_map(static fn (array $service): array => [...$service, 'reservation_code' => $sold[$key($service)]['reservation_code'] ?? null,
            'description'                                                                      => $sold[$key($service)]['description'] ?? null], $services);
    }

    /**
     * What changed in each line of an invoice since it was registered.
     *
     * @param  list<array<string, mixed>>  $lines  With supplier and currency.
     * @return array<string, list<string>> By service.
     */
    public function changes(string $operator, ?string $branchId, array $lines): array
    {
        $current = $this->current($operator, $branchId, $lines);

        return array_combine(array_column($lines, 'service_id'), array_map(static fn (array $line): array => self::differences($line, $current[$line['service_id']] ?? null), $lines));
    }

    /** @param list<array<string, mixed>> $lines @return array<string, SupplierService> */
    private function current(string $operator, ?string $branchId, array $lines): array
    {
        return array_column($this->services->byIds($operator, $branchId, array_values(array_unique(array_column($lines, 'service_id')))), null, 'service_id');
    }

    /** @param array<string, mixed> $line @param ?SupplierService $service @return list<string> */
    private static function differences(array $line, ?array $service): array
    {
        if ($service === null || $service['withdrawn']) {
            return ['withdrawn'];
        }

        return array_keys(array_filter([
            'supplier'         => $service['supplier_id'] !== $line['supplier_id'],
            'service_date'     => $service['service_date'] !== $line['service_date'],
            'execution_status' => $service['execution_status'] !== ($line['no_show'] ? 'no_show' : 'completed'),
            // Without a supplier there is no cost to compare.
            'cost' => $service['cost'] !== null && [$service['cost']['revision'], $service['cost']['currency'], $service['cost']['amount']]
                !== [$line['cost_revision'], $line['currency'], $line['committed_amount']],
        ]));
    }

    private static function page(array $rows, int $page): array
    {
        return ['data' => array_slice($rows, ($page - 1) * OperationLog::PAGE_SIZE, OperationLog::PAGE_SIZE), 'page' => $page,
            'has_more' => $page < OperationLog::MAX_PAGE && count($rows) > $page * OperationLog::PAGE_SIZE];
    }
}
