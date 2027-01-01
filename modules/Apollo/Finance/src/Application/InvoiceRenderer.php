<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

interface InvoiceRenderer
{
    /** @param array<string, mixed> $document @param ?string $logo PNG bytes @return string PDF bytes */
    public function render(array $document, ?string $logo): string;

    /** @param array<string, mixed> $document @param ?string $logo PNG bytes @return string PDF bytes */
    public function renderReceipt(array $document, ?string $logo): string;
}
