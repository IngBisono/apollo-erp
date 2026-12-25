<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use RuntimeException;

final class FinanceConflict extends RuntimeException
{
    public const RATE_MISSING = 'rate_missing';

    public const PERIOD_NOT_OPEN = 'period_not_open';

    public const CASH_DAY_CLOSED = 'cash_day_closed';

    public const CASH_INSUFFICIENT = 'cash_insufficient';

    public const REASON_REQUIRED = 'reason_required';

    public const NOT_RECONCILED = 'not_reconciled';

    /** @param string $errorCode What the caller can act on. Only the operations that publish it show it. */
    public function __construct(string $message = '', public readonly string $errorCode = 'conflict')
    {
        parent::__construct($message);
    }
}
