<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\TreasuryBox;

/** The last closing of its box. An earlier one is already part of a later count, so it admits neither its difference nor a reopening. */
final readonly class LastClosing
{
    public function __construct(private CashClosingStore $store, private BoxStore $boxes) {}

    /**
     * @return array{TreasuryBox, array<string, mixed>}
     *
     * @throws FinanceNotFound
     * @throws FinanceConflict
     */
    public function hold(string $operator, string $id, int $revision): array
    {
        $closing = $this->read($operator, $id);
        $box = new TreasuryBox($closing['branch_id'], 'cash', $closing['currency']);
        $this->boxes->hold($operator, $box->branchId, $box->role);
        // It may have been reopened while waiting.
        $closing = $this->read($operator, $id);
        if ($closing['status'] !== 'closed' || $closing['revision'] !== $revision
            || $closing['closing_date'] !== $this->boxes->closedThrough($operator, $box->branchId, $box->role)) {
            throw new FinanceConflict('It is not the last closing of its cash box.');
        }

        return [$box, $closing];
    }

    /** @phpstan-impure */
    private function read(string $operator, string $id): array
    {
        return $this->store->find($operator, null, $id) ?? throw new FinanceNotFound;
    }
}
