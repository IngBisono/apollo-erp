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

    public const NOT_RECONCILED = 'not_reconciled';

    public const INVOICE_NUMBER_REPEATED = 'invoice_number_repeated';

    public const EXPENSE_RECEIPT_REPEATED = 'expense_receipt_repeated';

    public const SERVICE_INVOICED = 'service_invoiced';

    public const OWN_INVOICE = 'supplier_invoice_registered_by_payer';

    public const SERVICE_CHANGED = 'service_changed';

    public const EXPORT_TOO_LARGE = 'export_too_large';

    /** @param string $errorCode What the caller can act on. Only the operations that publish it show it. */
    public function __construct(string $message = '', public readonly string $errorCode = 'conflict')
    {
        parent::__construct($message);
    }
}
