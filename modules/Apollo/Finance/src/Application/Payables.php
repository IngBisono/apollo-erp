<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

/** Balances of supplier invoices. A member limited to one branch reads only its own. */
final readonly class Payables
{
    public function __construct(private FinanceOperations $operations, private PayableStore $store) {}

    public function invoices(array $filters, int $page): array
    {
        $actor = $this->operations->reader();

        return $this->store->invoices($actor->operatorId, $actor->branchId, $filters, $page);
    }
}
