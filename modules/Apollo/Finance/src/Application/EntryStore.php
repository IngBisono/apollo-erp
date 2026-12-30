<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

interface EntryStore
{
    public function company(string $operator): ?int;

    /** Whether the provisioned catalog of the operator includes the branch. */
    public function hasBranch(string $operator, string $branchId): bool;

    /**
     * Journal and accounts of the operator for the given roles: the shared ones plus those of the branch.
     *
     * @param  list<string>  $accounts
     * @return array{journal_id: ?int, accounts: array<string, array{account_id: int, currency: ?string}>}
     */
    public function resolve(string $operator, ?string $branchId, string $journal, array $accounts): array;

    /**
     * Links and seals a posted move. The database verifies it here and freezes it from this point.
     *
     * @param  array{id: string, move_id: int, number: string, journal: string, branch_id: ?string, entry_date: string, currency: string, rate_id: ?string, rate: ?string, reverses_entry_id?: string, receipt_entry_id?: string, invoice_entry_id?: string, payment_entry_id?: string, supplier_invoice_entry_id?: string, cash_closing_id?: string}  $entry
     */
    public function seal(string $operator, array $entry): void;

    public function find(string $operator, ?string $branchId, string $id): ?array;

    /** @param array{from?: string, to?: string, journal?: string} $filters */
    public function list(string $operator, ?string $branchId, array $filters, int $page): array;

    /** @return array<int, string> Account id to role. */
    public function accountRoles(string $operator): array;
}
