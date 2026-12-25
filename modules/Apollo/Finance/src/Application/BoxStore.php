<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

/** Cash boxes and banks as the ledger knows them. A box is identified by its branch and the role of its account. */
interface BoxStore
{
    /** Makes everything that moves or counts the box wait until the transaction ends. */
    public function hold(string $operator, string $branchId, string $role): void;

    /** Last day that was counted and not reopened. Nothing else enters that day or an earlier one. */
    public function closedThrough(string $operator, string $branchId, string $role): ?string;

    /** Balance at the end of a day, in the currency of the box. */
    public function balance(string $operator, string $branchId, string $role, string $date): string;

    /** The lowest balance at the end of any day from the given one on. */
    public function lowest(string $operator, string $branchId, string $role, string $date): string;

    /** @return list<array{branch_id: string, type: string, currency: string, balance_date: ?string, balance: ?string}> A cash box only tells what it had at its last closing. */
    public function boxes(string $operator, ?string $branchId, string $today): array;

    /** @param array{from?: string, to?: string} $filters */
    public function movements(string $operator, string $branchId, string $role, array $filters, int $page): array;
}
