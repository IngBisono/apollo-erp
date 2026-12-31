<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\TreasuryBox;

interface SupplierPaymentStore
{
    public function hold(string $operator, array $invoiceIds, array $paymentIds): void;

    public function propose(string $operator, array $payment, array $allocations): void;

    public function post(string $operator, string $id, array $posting): void;

    public function reverse(string $operator, string $id, array $reversal): void;

    public function apply(string $operator, array $application): void;

    public function release(string $operator, array $release): void;

    public function find(string $operator, ?string $branch, string $id): ?array;

    public function list(string $operator, ?string $branch, array $filters, int $page): array;

    public function pendingCash(string $operator, TreasuryBox $box, string $through): bool;

    public function active(string $operator, ?string $invoice, ?string $payment): array;

    public function pendingRelease(string $operator, array $ids): bool;

    public function appliedAmount(string $operator, ?string $invoice, ?string $payment): string;

    public function applications(string $operator, ?string $branch, array $filters, int $page): array;

    public function affected(string $operator, string $approvalId): array;
}
