<?php

declare(strict_types=1);

namespace Apollo\Platform\Contracts;

interface RestoredQueueReconciliation
{
    /**
     * Remove restored jobs from the runnable and retryable queues and retain
     * them privately for human review, within the caller's offline transaction.
     *
     * @return array<string, int> Counts only, suitable for the activation receipt.
     */
    public function quarantine(string $restoreId): array;
}
