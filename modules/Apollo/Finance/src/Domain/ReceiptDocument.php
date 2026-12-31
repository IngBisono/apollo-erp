<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

/** What the PDF of a receipt prints, field by field: only what proves the money was received. */
final class ReceiptDocument
{
    public const METHODS = [
        'cash'     => 'Efectivo',
        'transfer' => 'Transferencia',
        'terminal' => 'Tarjeta por terminal',
    ];

    /**
     * Never lists applied invoices, internal notes, reversal reasons, suppliers or costs.
     *
     * @param  array<string, mixed>  $receipt
     * @param  array<string, string>  $company
     * @return array<string, mixed>
     */
    public static function of(array $receipt, array $company, ?string $reservationCode = null): array
    {
        return [
            'title'              => 'Recibo de cobro',
            'company'            => $company,
            'number'             => $receipt['number'],
            'date'               => $receipt['receipt_date'],
            'customer_type'      => $receipt['customer']['type'],
            'customer_name'      => $receipt['customer']['name'],
            'reservation_code'   => $receipt['customer']['type'] === 'holder' ? $reservationCode : null,
            'branch_id'          => $receipt['branch_id'],
            'method'             => self::METHODS[$receipt['method']],
            'reference'          => $receipt['reference'],
            'currency'           => $receipt['currency'],
            'amount'             => $receipt['amount'],
            'rate'               => $receipt['rate'],
            'total_pesos'        => $receipt['rate'] === null ? null : Cents::format((new ExchangeRate($receipt['rate']))->pesos(Cents::parse($receipt['amount']))),
            'registered_by_name' => $receipt['registered_by_name'] ?? null,
            'reversal_date'      => $receipt['status'] === 'reversed' ? ($receipt['reversal']['reversal_date'] ?? null) : null,
            'notice'             => InvoiceDraft::NOTICE,
        ];
    }
}
