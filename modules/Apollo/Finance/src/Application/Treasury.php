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

    /**
     * A cash box only tells what moved it until its last closed day: the rest would add up to what the next count expects.
     *
     * @param  array{from?: string, to?: string}  $filters
     */
    public function movements(TreasuryBox $box, array $filters, int $page): array
    {
        $operator = $this->records->reader($box->branchId)->operatorId;
        if (in_array($box->role, TreasuryBox::CASH, true)) {
            $closed = $this->store->closedThrough($operator, $box->branchId, $box->role);
            if ($closed === null) {
                return ['data' => [], 'page' => $page, 'has_more' => false];
            }
            $filters['to'] = min($filters['to'] ?? $closed, $closed);
        }

        return $this->store->movements($operator, $box->branchId, $box->role, $filters, $page);
    }
}
