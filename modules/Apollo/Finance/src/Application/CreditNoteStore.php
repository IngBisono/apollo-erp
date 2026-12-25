<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

interface CreditNoteStore
{
    /** @param array{id: string, invoice_id: string, voids_invoice: bool, base_amount: string, tax_amount: string, total_amount: string} $request @param non-empty-list<int> $positions */
    public function request(string $operator, array $request, array $positions): void;

    /** @return ?array{invoice_number: string, voids_invoice: bool, currency: string, total_amount: string, customer_name: string} Before it has an approval. */
    public function subject(string $operator, string $id): ?array;

    /** The request with its decision and, once approved, its note. */
    public function find(string $operator, ?string $branchId, string $id): ?array;

    /** @param array{status?: string, invoice_id?: string} $filters */
    public function list(string $operator, ?string $branchId, array $filters, int $page): array;

    /** @return list<array<string, mixed>> Lines of the invoice in the request, with the note that credited each one. */
    public function lines(string $operator, string $id): array;

    /** @return list<array{number: string, note_date: string, total_amount: string}> Approved notes of one invoice, oldest first. */
    public function issued(string $operator, string $invoiceId): array;

    /** Makes the notes of one invoice wait for each other until the transaction ends. */
    public function hold(string $operator, string $invoiceId): void;

    /**
     * Saves the approved request as a note, copying the invoice and its lines.
     *
     * @param  array{entry_id: string, note_date: string, notice: string, issued_by_user_id: int, issued_at: string}  $issue
     *
     * @throws FinanceConflict when another note credited one of the lines
     */
    public function issue(string $operator, string $id, array $issue): void;
}
