<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Application\InvoiceRenderer;
use Apollo\Finance\Domain\EntryDraft;
use Apollo\Platform\Documents\PdfPrinter;

/** Every value is escaped. */
final readonly class DompdfInvoiceRenderer implements InvoiceRenderer
{
    private const CSS = <<<'CSS'
        @page { margin: 30pt 40pt 52pt; }
        body { font-family: "DejaVu Sans", sans-serif; font-size: 8.5pt; line-height: 1.3; color: #1f2933; }
        table { width: 100%; border-collapse: collapse; table-layout: fixed; }
        td, th { padding: 0; vertical-align: top; text-align: left; }
        h1 { margin: 0; font-size: 15pt; font-weight: bold; }
        img { max-width: 150pt; max-height: 76pt; }
        .text { overflow-wrap: break-word; word-wrap: break-word; }
        .right { text-align: right; }
        .head { border-bottom: 1pt solid #9aa5b1; margin-bottom: 10pt; }
        .head td { padding-bottom: 8pt; vertical-align: middle; }
        .trade { font-size: 12pt; font-weight: bold; }
        .number { color: #1d4f7c; font-size: 13pt; font-weight: bold; }
        .label { display: block; color: #52606d; font-size: 7pt; }
        .value { display: block; font-weight: bold; }
        .customer { margin: 8pt 0 10pt; padding: 6pt 8pt; background: #eceff2; }
        .lines { font-size: 7.5pt; }
        .lines th { padding: 4pt 5pt 4pt 0; border-bottom: 1pt solid #9aa5b1; color: #52606d; font-size: 7pt; vertical-align: bottom; }
        .lines td { padding: 4pt 5pt 4pt 0; border-bottom: 0.5pt solid #cbd2d9; }
        .lines tr { page-break-inside: avoid; }
        .lines .right { padding-right: 0; }
        .lines .quantity { padding-right: 8pt; text-align: right; }
        .totals { width: 46%; margin: 10pt 0 0 54%; page-break-inside: avoid; }
        .totals td { padding: 0 0 4pt; }
        .totals .total td { padding-top: 5pt; border-top: 1pt solid #9aa5b1; font-size: 11pt; font-weight: bold; }
        .corrects { margin-top: 5pt; }
        .credit { margin-top: 10pt; page-break-inside: avoid; }
        .voided { position: fixed; top: -21pt; left: 0; right: 0; color: #9b1c1c; font-size: 9.5pt; font-weight: bold; text-align: center; }
        .stamp { position: fixed; top: 270pt; left: 0; right: 0; color: #f7dcdc; font-size: 92pt; font-weight: bold; line-height: 1; text-align: center; transform: rotate(-35deg); z-index: -1; }
        .notice { margin-top: 14pt; padding: 6pt 8pt; border: 0.75pt solid #9aa5b1; text-align: center; font-weight: bold; page-break-inside: avoid; }
        .foot { position: fixed; bottom: -34pt; left: 0; right: 0; border-top: 0.75pt solid #cbd2d9; padding-top: 4pt; color: #52606d; font-size: 7pt; text-align: center; }
        CSS;

    /** Header, width and class of each column of the lines. */
    private const COLUMNS = [
        ['Reserva', 11, ''], ['Referencia', 13, ''], ['Titular', 19, ''], ['Fecha', 12, ''], ['Descripción', 25, ''], ['Cant.', 7, 'quantity'], ['Importe', 13, 'right'],
    ];

    public function __construct(private PdfPrinter $printer) {}

    public function render(array $document, ?string $logo): string
    {
        return $this->printer->print($this->html($document, $logo), $document['title'].' '.$document['number']);
    }

    /** @param array<string, mixed> $document */
    private function html(array $document, ?string $logo): string
    {
        $company = $document['company'];
        $fortnight = $document['fortnight'];
        $corrects = $document['corrects'];
        $credit = $document['credit'];

        $header = '<table class="head"><tr><td>'
            .($logo === null ? '' : '<img alt="'.self::e($company['trade_name']).'" src="data:image/png;base64,'.base64_encode($logo).'">')
            .'</td><td class="right text"><div class="trade">'.self::e($company['trade_name']).'</div><div>'.self::e($company['legal_name'])
            .'</div><div>RNC: '.self::e($company['tax_id']).'</div></td></tr></table>'
            .'<table><tr><td><h1>'.self::e($document['title']).'</h1><div class="number">'.self::e($document['number']).'</div></td><td class="right"><div>Fecha: '
            .PdfPrinter::date($document['date']).'</div>'
            .($fortnight === null ? '' : '<div>Quincena: '.PdfPrinter::date($fortnight['from']).' al '.PdfPrinter::date($fortnight['to']).'</div>')
            .'<div>Moneda: '.self::e($document['currency']).'</div></td></tr></table>'
            .'<div class="customer text"><span class="label">Cliente</span><span class="value">'.self::e($document['customer_name']).'</span>'
            .($corrects === null ? '' : '<span class="label corrects">Factura que corrige</span><span class="value">'.self::e($corrects['number']).' del '.PdfPrinter::date($corrects['date']).'</span>')
            .'</div>';

        return '<!DOCTYPE html><html lang="'.PdfPrinter::LANGUAGE.'"><head><meta charset="utf-8"><title>'.self::e($document['title'].' '.$document['number'])
            .'</title><style>'.self::CSS.'</style></head><body><div class="foot text">'
            .self::e(implode(' · ', array_filter([$company['address'], $company['phone'], $company['email'], $company['website']])))
            .'</div>'.($credit !== null && $credit['voided'] ? $this->voided($credit['notes']) : '')
            .$header.$this->lines($document['lines']).$this->totals($document).($credit === null ? '' : $this->credit($credit, $document['currency']))
            .'<div class="notice text">'.self::e($document['notice']).'</div></body></html>';
    }

    /** On every page. The last note is the one that left nothing to charge. @param non-empty-list<array{number: string, date: string}> $notes */
    private function voided(array $notes): string
    {
        return '<div class="stamp">ANULADA</div><div class="voided">ANULADA por la nota de crédito '.self::note($notes[array_key_last($notes)]).'</div>';
    }

    /** @param array{notes: list<array{number: string, date: string}>, amount: string} $credit */
    private function credit(array $credit, string $currency): string
    {
        return '<div class="credit text">'.(count($credit['notes']) === 1 ? 'Nota de crédito: ' : 'Notas de crédito: ').implode('; ', array_map(self::note(...), $credit['notes']))
            .'. Importe acreditado: '.self::e(self::money($credit['amount'], $currency)).'.</div>';
    }

    /** @param array{number: string, date: string} $note */
    private static function note(array $note): string
    {
        return self::e($note['number']).' del '.PdfPrinter::date($note['date']);
    }

    /** @param list<array<string, mixed>> $lines */
    private function lines(array $lines): string
    {
        $row = static fn (string $tag, array $cells): string => '<tr>'.implode('', array_map(
            static fn (array $column, string $cell): string => '<'.$tag.' class="text '.$column[2].'" style="width: '.$column[1].'%">'.$cell.'</'.$tag.'>', self::COLUMNS, $cells,
        )).'</tr>';

        return '<table class="lines"><thead>'.$row('th', array_column(self::COLUMNS, 0)).'</thead><tbody>'.implode('', array_map(static fn (array $line): string => $row('td', [
            self::e($line['reservation_code']), self::e($line['agency_reference'] ?? '—'), self::e($line['holder_name']), PdfPrinter::date($line['service_date']),
            self::e($line['description']), (string) $line['quantity'], self::grouped($line['amount']),
        ]), $lines)).'</tbody></table>';
    }

    /** @param array<string, mixed> $document */
    private function totals(array $document): string
    {
        $currency = $document['currency'];
        $rows = [
            ['', 'Base', self::money($document['base_amount'], $currency)],
            ['', 'Impuesto', $document['tax_amount'] === null ? 'Exento' : self::money($document['tax_amount'], $currency)],
            ['total', 'Total', self::money($document['total_amount'], $currency)],
        ];
        if ($document['rate'] !== null) {
            $rows[] = ['', 'Tasa', 'RD$ '.preg_replace('/(\.[0-9]{2}[0-9]*?)0+$/', '$1', $document['rate']).' por '.$currency];
            $rows[] = ['', 'Equivalente en pesos', self::money($document['total_pesos'], EntryDraft::LOCAL_CURRENCY)];
        }

        return '<table class="totals">'.implode('', array_map(
            static fn (array $row): string => '<tr class="'.$row[0].'"><td>'.$row[1].'</td><td class="right">'.self::e($row[2]).'</td></tr>', $rows,
        )).'</table>';
    }

    private static function money(string $amount, string $currency): string
    {
        return $currency === EntryDraft::LOCAL_CURRENCY ? 'RD$ '.self::grouped($amount) : self::grouped($amount).' '.$currency;
    }

    /** Thousands separators without floating point. */
    private static function grouped(string $amount): string
    {
        return (string) preg_replace('/\B(?=(?:[0-9]{3})+\.)/', ',', $amount);
    }

    private static function e(string $value): string
    {
        return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    }
}
