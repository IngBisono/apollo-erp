<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

/** What the PDF of an invoice or of a credit note prints, field by field: only what was saved when it was issued. */
final class InvoiceDocument
{
    /**
     * @param  array<string, mixed>  $invoice  With its lines.
     * @param  array<string, string>  $company
     * @param  list<array{number: string, note_date: string, total_amount: string}>  $notes  Approved over it, oldest first.
     * @return array<string, mixed>
     */
    public static function of(array $invoice, array $company, array $notes = []): array
    {
        $credited = array_sum(array_map(Cents::parse(...), array_column($notes, 'total_amount')));
        $fortnight = $invoice['fortnight_start'] === null ? null : new Fortnight($invoice['fortnight_start']);

        return [
            'title'         => 'Factura',
            'company'       => $company,
            'number'        => $invoice['number'],
            'date'          => $invoice['invoice_date'],
            'due_date'      => $invoice['due_date'] ?? null,
            'corrects'      => null,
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
            'base_amount' => $invoice['base_amount'],
            // Null when every line is exempt, which is not the same as a tax of zero.
            'tax_amount'   => array_unique(array_column($invoice['lines'], 'tax_treatment')) === ['exempt'] ? null : $invoice['tax_amount'],
            'total_amount' => $invoice['total_amount'],
            'rate'         => $invoice['rate'],
            'total_pesos'  => $invoice['rate'] === null ? null : Cents::format((new ExchangeRate($invoice['rate']))->pesos(Cents::parse($invoice['total_amount']))),
            'credit'       => $notes === [] ? null : [
                'voided' => $credited === Cents::parse($invoice['total_amount']),
                'notes'  => array_map(static fn (array $note): array => ['number' => $note['number'], 'date' => $note['note_date']], $notes),
                'amount' => Cents::format($credited),
            ],
            'notice' => $invoice['notice'],
        ];
    }

    /**
     * The reason is left out: it is written for whoever decides, not for the customer.
     *
     * @param  array<string, mixed>  $note  Approved, with its lines.
     * @param  array<string, string>  $company
     * @return array<string, mixed>
     */
    public static function ofNote(array $note, array $company): array
    {
        return [
            ...self::of([...$note, 'invoice_date' => $note['note_date'], 'due_date' => null, 'fortnight_start' => null], $company),
            'title'    => 'Nota de crédito',
            'corrects' => ['number' => $note['invoice_number'], 'date' => $note['invoice_date']],
        ];
    }

    public static function filename(string $kind, string $number): string
    {
        return $kind.'-'.trim((string) preg_replace('/[^A-Za-z0-9]+/', '-', $number), '-').'.pdf';
    }
}
