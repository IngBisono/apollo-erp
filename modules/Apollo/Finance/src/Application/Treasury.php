<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\FinanceClock;
use Apollo\Finance\Domain\TreasuryBox;

/** What every cash box and bank holds, and what moved it. */
final readonly class Treasury
{
    public function __construct(private BoxStore $store, private TreasuryRecords $records, private FinanceClock $clock) {}

    public function boxes(): array
    {
        $actor = $this->records->reader();

        return $this->store->boxes($actor->operatorId, $actor->branchId, $this->clock->today()->value);
    }

    /** @param array{from?: string, to?: string} $filters */
    public function movements(TreasuryBox $box, array $filters, int $page): array
    {
        return $this->store->movements($this->records->reader($box->branchId)->operatorId, $box->branchId, $box->role, $filters, $page);
    }
}
