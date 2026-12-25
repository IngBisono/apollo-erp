<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Application\InvoiceDocumentStore;
use Apollo\Identity\Contracts\AuthorizedActor;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;

final readonly class PostgresInvoiceDocumentStore implements InvoiceDocumentStore
{
    public function __construct(private ConnectionInterface $database) {}

    public function lock(string $operator, string $invoiceId): void
    {
        $this->database->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['apollo.finance.invoice-document.'.$operator.'.'.$invoiceId]);
    }

    public function exists(string $operator, string $invoiceId): bool
    {
        return $this->document($operator, $invoiceId)->exists();
    }

    public function add(AuthorizedActor $actor, string $invoiceId, string $pdf): void
    {
        $this->database->insert(
            "INSERT INTO apollo_finance_invoice_documents (operator_id, invoice_id, pdf, created_by_user_id, created_at) VALUES (?, ?, decode(?, 'base64'), ?, ?)",
            [$actor->operatorId, $invoiceId, base64_encode($pdf), $actor->userId, gmdate('c')],
        );
    }

    public function pdf(string $operator, string $invoiceId): string
    {
        $row = $this->document($operator, $invoiceId)->selectRaw("encode(pdf, 'base64') AS pdf")->firstOrFail();

        return (string) base64_decode((string) $row->pdf);
    }

    private function document(string $operator, string $invoiceId): Builder
    {
        return $this->database->table('apollo_finance_invoice_documents')->where('operator_id', $operator)->where('invoice_id', $invoiceId);
    }
}
