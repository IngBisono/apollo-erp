<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

/** What part of each receipt pays each invoice. */
interface ApplicationStore
{
    /** @param array{id: string, receipt_id: string, invoice_id: string, entry_id: string, amount: string, application_date: string, applied_by_user_id: int, applied_at: string} $application */
    public function apply(string $operator, array $application): void;

    /** @param array{id: string, application_id: string, receipt_id: string, invoice_id: string, approval_id: string, entry_id: string, amount: string, release_date: string, released_by_user_id: int, released_at: string} $release */
    public function release(string $operator, array $release): void;

    /** A member limited to one branch must see both the receipt and the invoice. */
    public function find(string $operator, ?string $branchId, string $id): ?array;

    /** @return list<array<string, mixed>> What still applies, the last one first. */
    public function applied(string $operator, ?string $receiptId, ?string $invoiceId): array;

    /**
     * A member limited to one branch sees the ones of its receipts or of its invoices, without the other side when it belongs to another branch.
     *
     * @param  array{receipt_id?: string, invoice_id?: string}  $filters
     */
    public function list(string $operator, ?string $branchId, array $filters, int $page): array;
}
