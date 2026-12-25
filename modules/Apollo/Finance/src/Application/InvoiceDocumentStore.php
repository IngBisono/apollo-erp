<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Identity\Contracts\AuthorizedActor;

/** The only PDF of each invoice. It never changes once saved. */
interface InvoiceDocumentStore
{
    /** Serializes the first downloads of one invoice until the transaction ends. */
    public function lock(string $operator, string $invoiceId): void;

    public function exists(string $operator, string $invoiceId): bool;

    public function add(AuthorizedActor $actor, string $invoiceId, string $pdf): void;

    public function pdf(string $operator, string $invoiceId): string;
}
