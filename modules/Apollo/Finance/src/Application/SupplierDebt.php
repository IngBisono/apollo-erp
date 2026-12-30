<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Finance\Domain\EntryLine;
use Apollo\Identity\Contracts\AuthorizedActor;

/** The entries of a supplier invoice: the cost of the services against what is owed, and the way back. */
final readonly class SupplierDebt
{
    public const ENTITY = 'supplier_invoice';

    private const JOURNAL = 'purchases';

    public function __construct(private SupplierInvoiceStore $store, private PostEntry $ledger) {}

    /** @param ?string $approvalId Null when the invoice is what was agreed. */
    public function post(AuthorizedActor $actor, string $operationId, array $invoice, ?string $approvalId): void
    {
        $name = mb_substr($invoice['supplier']['name'], 0, 200);
        $entry = $this->ledger->post(FinanceOperation::derived($operationId, 'entry', 'posted', $invoice['id'], 1, [])->operationId,
            new EntryDraft(self::JOURNAL, BusinessDate::on($invoice['invoice_date']), $invoice['currency'], mb_substr(self::title($invoice).': '.$name, 0, 200),
                [EntryLine::debit('cost', $invoice['total_amount'], 'Costo de servicios'), EntryLine::credit('payable', $invoice['total_amount'], $name)], $invoice['branch_id']));
        $this->store->post($actor->operatorId, $invoice['id'], ['entry_id' => $entry['id'], 'approval_id' => $approvalId, 'posted_by_user_id' => $actor->userId, 'posted_at' => gmdate('c')]);
    }

    public function void(AuthorizedActor $actor, string $operationId, array $invoice, string $approvalId, BusinessDate $date): void
    {
        $name = mb_substr($invoice['supplier']['name'], 0, 200);
        $entry = $this->ledger->reverse(FinanceOperation::derived($operationId, 'entry', 'posted', $invoice['id'], 1, [])->operationId,
            new EntryDraft(self::JOURNAL, $date, $invoice['currency'], mb_substr('Anulación de '.$invoice['entry_number'].': '.$name, 0, 200),
                [EntryLine::debit('payable', $invoice['total_amount'], $name), EntryLine::credit('cost', $invoice['total_amount'], 'Costo de servicios')], $invoice['branch_id']),
            $invoice['entry_id'], 0);
        $this->store->void($actor->operatorId, $invoice['id'], ['approval_id' => $approvalId, 'entry_id' => $entry['id'], 'void_date' => $date->value,
            'voided_by_user_id'                                               => $actor->userId, 'voided_at' => gmdate('c')]);
    }

    /** @throws FinanceConflict when it is no longer in that status and revision */
    public function current(string $operator, string $id, int $revision, string $status): array
    {
        $invoice = $this->store->find($operator, null, $id) ?? throw new FinanceNotFound;

        return $invoice['status'] === $status && $invoice['revision'] === $revision ? $invoice : throw new FinanceConflict('The supplier invoice changed.');
    }

    public static function title(array $invoice): string
    {
        return $invoice['number'] === null ? 'Cuenta de proveedor sin documento' : 'Factura de proveedor '.$invoice['number'];
    }
}
