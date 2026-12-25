<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

/** What the PDF of an invoice prints, field by field: only what was saved when it was issued. */
final class InvoiceDocument
{
    /**
     * @param  array<string, mixed>  $invoice  With its lines.
     * @param  array<string, string>  $company
     * @return array<string, mixed>
     */
    public static function of(array $invoice, array $company): array
    {
        $fortnight = $invoice['fortnight_start'] === null ? null : new Fortnight($invoice['fortnight_start']);

        return [
            'company'       => $company,
            'number'        => $invoice['number'],
            'invoice_date'  => $invoice['invoice_date'],
            'fortnight'     => $fortnight === null ? null : ['from' => $fortnight->from, 'to' => $fortnight->to],
            'customer_name' => $invoice['customer']['name'],
            'currency'      => $invoice['currency'],
            'lines'         => array_map(static fn (array $line): array => [
                'reservation_code' => $line['reservation_code'],
                'agency_reference' => $line['agency_reference'],
                'holder_name'      => $line['holder_name'],
                'service_date'     => $line['service_date'],
                'description'      => $line['description'],
                'quantity'         => $line['quantity'],
                'amount'           => $line['base_amount'],
            ], $invoice['lines']),
            'base_amount'  => $invoice['base_amount'],
            // Null when every line is exempt, which is not the same as a tax of zero.
            'tax_amount'   => array_unique(array_column($invoice['lines'], 'tax_treatment')) === ['exempt'] ? null : $invoice['tax_amount'],
            'total_amount' => $invoice['total_amount'],
            'rate'         => $invoice['rate'],
            'total_pesos'  => $invoice['rate'] === null ? null : Cents::format((new ExchangeRate($invoice['rate']))->pesos(Cents::parse($invoice['total_amount']))),
            'notice'       => $invoice['notice'],
        ];
    }
}
