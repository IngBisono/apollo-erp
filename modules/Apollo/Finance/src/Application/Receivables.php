<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\FinanceClock;

/** Balances of invoices and customers. A member limited to one branch reads them from the invoices and receipts it sees. */
final readonly class Receivables
{
    public function __construct(private FinanceOperations $operations, private ReceivableStore $store, private CustomerNames $customers, private FinanceClock $clock) {}

    public function invoices(array $filters, int $page): array
    {
        $actor = $this->operations->reader();
        $today = $this->clock->today()->value;

        return [...$this->store->invoices($actor->operatorId, $actor->branchId, $today, $filters, $page), 'as_of' => $today];
    }

    public function statement(array $filters, int $page): array
    {
        $actor = $this->operations->reader();
        $today = $this->clock->today()->value;
        $agency = $filters['agency_id'] ?? null;
        $reservation = $filters['reservation_id'] ?? null;
        $name = $this->customers->of($actor, $agency, $reservation);

        return [...$this->store->movements($actor->operatorId, $actor->branchId, $filters, $page),
            'customer' => ['type' => $agency === null ? 'holder' : 'agency', 'agency_id' => $agency, 'reservation_id' => $reservation, 'name' => $name],
            'currency' => $filters['currency'],
            'summary'  => $this->store->summary($actor->operatorId, $actor->branchId, $today, $filters),
            'as_of'    => $today];
    }

    public function aging(array $filters, int $page): array
    {
        $actor = $this->operations->reader();
        $today = $this->clock->today()->value;

        return [...$this->store->aging($actor->operatorId, $actor->branchId, $today, $filters, $page), 'as_of' => $today];
    }
}
