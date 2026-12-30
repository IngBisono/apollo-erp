<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\FinanceClock;
use Apollo\Parties\Contracts\SupplierDirectory;

/** Balances of supplier invoices and suppliers. A member limited to one branch reads only its own. */
final readonly class Payables
{
    public function __construct(private FinanceOperations $operations, private PayableStore $store, private SupplierDirectory $suppliers, private FinanceClock $clock) {}

    public function invoices(array $filters, int $page): array
    {
        $actor = $this->operations->reader();

        return $this->store->invoices($actor->operatorId, $actor->branchId, $filters, $page);
    }

    public function statement(array $filters, int $page): array
    {
        $actor = $this->operations->reader();
        $supplier = $this->suppliers->supplier($actor->operatorId, $filters['supplier_id']) ?? throw new FinanceNotFound;
        $name = trim((string) ($supplier['name'] ?? ''));
        $name = $name !== '' ? $name : throw new FinanceConflict('The supplier has no name.');

        return [...$this->store->movements($actor->operatorId, $actor->branchId, $filters, $page),
            'supplier' => ['id' => $filters['supplier_id'], 'name' => $name],
            'currency' => $filters['currency'], 'summary' => $this->store->summary($actor->operatorId, $actor->branchId, $filters)];
    }

    public function aging(array $filters, int $page): array
    {
        $actor = $this->operations->reader();
        $today = $this->clock->today()->value;

        return [...$this->store->aging($actor->operatorId, $actor->branchId, $today, $filters, $page), 'as_of' => $today];
    }
}
