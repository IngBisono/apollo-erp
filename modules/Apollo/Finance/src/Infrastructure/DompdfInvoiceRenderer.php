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
        .details { margin: 6pt 0 10pt; font-size: 8.5pt; }
        .details td { padding: 4pt 8pt 4pt 0; border-bottom: 0.5pt solid #cbd2d9; }
        .details th { width: 28%; padding: 4pt 8pt 4pt 0; border-bottom: 0.5pt solid #cbd2d9; color: #52606d; font-weight: normal; }
        .corrects { margin-top: 5pt; }
        .credit { margin-top: 10pt; page-break-inside: avoid; }
        .voided { position: fixed; top: -21pt; left: 0; right: 0; color: #9b1c1c; font-size: 9.5pt; font-weight: bold; text-align: center; }
        .stamp { position: fixed; top: 270pt; left: 0; right: 0; color: #f7dcdc; font-size: 92pt; font-weight: bold; line-height: 1; text-align: center; transform: rotate(-35deg); z-index: -1; }
        .stamp.reversed { font-size: 74pt; }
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

    public function renderReceipt(array $document, ?string $logo): string
    {
        return $this->printer->print($this->receiptHtml($document, $logo), $document['title'].' '.$document['number']);
    }

    /** @param array<string, mixed> $document */
    private function html(array $document, ?string $logo): string
    {
        $fortnight = $document['fortnight'];
        $corrects = $document['corrects'];
        $credit = $document['credit'];

        $header = $this->companyHeader($document['company'], $logo)
            .'<table><tr><td><h1>'.self::e($document['title']).'</h1><div class="number">'.self::e($document['number']).'</div></td><td class="right"><div>Fecha: '
            .PdfPrinter::date($document['date']).'</div>'
            .(($document['due_date'] ?? null) === null ? '' : '<div>Vence el '.PdfPrinter::date($document['due_date']).'</div>')
            .($fortnight === null ? '' : '<div>Quincena: '.PdfPrinter::date($fortnight['from']).' al '.PdfPrinter::date($fortnight['to']).'</div>')
            .'<div>Moneda: '.self::e($document['currency']).'</div></td></tr></table>'
            .'<div class="customer text"><span class="label">Cliente</span><span class="value">'.self::e($document['customer_name']).'</span>'
            .($corrects === null ? '' : '<span class="label corrects">Factura que corrige</span><span class="value">'.self::e($corrects['number']).' del '.PdfPrinter::date($corrects['date']).'</span>')
            .'</div>';

        return $this->wrapDocument(
            $document['title'].' '.$document['number'],
            $document['company'],
            ($credit !== null && $credit['voided'] ? $this->voided($credit['notes']) : '')
            .$header.$this->lines($document['lines']).$this->totals($document).($credit === null ? '' : $this->credit($credit, $document['currency']))
            .'<div class="notice text">'.self::e($document['notice']).'</div>',
        );
    }

    /** @param array<string, mixed> $document */
    private function receiptHtml(array $document, ?string $logo): string
    {
        $currency = $document['currency'];
        $payer = $document['customer_type'] === 'agency'
            ? '<span class="label">Agencia</span><span class="value">'.self::e($document['customer_name']).'</span>'
            : '<span class="label">Titular</span><span class="value">'.self::e($document['customer_name']).'</span>'
                .($document['reservation_code'] === null ? '' : '<span class="label corrects">Reserva (venta directa)</span><span class="value">'.self::e($document['reservation_code']).'</span>');

        $header = $this->companyHeader($document['company'], $logo)
            .'<table><tr><td><h1>'.self::e($document['title']).'</h1><div class="number">'.self::e($document['number']).'</div></td><td class="right"><div>Fecha: '
            .PdfPrinter::date($document['date']).'</div><div>Moneda: '.self::e($currency).'</div></td></tr></table>'
            .'<div class="customer text">'.$payer.'</div>';

        $details = '<table class="details">'
            .'<tr><th>Medio de pago</th><td class="text">'.self::e($document['method']).'</td></tr>'
            .'<tr><th>Referencia</th><td class="text">'.self::e($document['reference'] ?? 'Sin referencia').'</td></tr>'
            .'<tr><th>Sucursal</th><td class="text">'.self::e($document['branch_id']).'</td></tr>'
            .'<tr><th>Registrado por</th><td class="text">'.self::e($document['registered_by_name'] ?? '—').'</td></tr>'
            .'</table>';

        $totals = [
            ['total', 'Importe recibido', self::money($document['amount'], $currency)],
            ...$this->rateRows($document),
        ];
        $amounts = '<table class="totals">'.implode('', array_map(
            static fn (array $row): string => '<tr class="'.$row[0].'"><td>'.$row[1].'</td><td class="right">'.self::e($row[2]).'</td></tr>', $totals,
        )).'</table>';

        $reversed = $document['reversal_date'] === null ? ''
            : '<div class="stamp reversed">REVERSADO</div><div class="voided">REVERSADO el '.PdfPrinter::date($document['reversal_date']).'</div>';

        return $this->wrapDocument(
            $document['title'].' '.$document['number'],
            $document['company'],
            $reversed.$header.$details.$amounts
            .'<div class="credit text">Este recibo deja constancia del importe recibido; no enumera facturas aplicadas ni acredita su saldo.</div>'
            .'<div class="notice text">'.self::e($document['notice']).'</div>',
        );
    }

    /** @param array<string, string> $company */
    private function companyHeader(array $company, ?string $logo): string
    {
        return '<table class="head"><tr><td>'
            .($logo === null ? '' : '<img alt="'.self::e($company['trade_name']).'" src="data:image/png;base64,'.base64_encode($logo).'">')
            .'</td><td class="right text"><div class="trade">'.self::e($company['trade_name']).'</div><div>'.self::e($company['legal_name'])
            .'</div><div>RNC: '.self::e($company['tax_id']).'</div></td></tr></table>';
    }

    /** @param array<string, string> $company */
    private function wrapDocument(string $title, array $company, string $body): string
    {
        return '<!DOCTYPE html><html lang="'.PdfPrinter::LANGUAGE.'"><head><meta charset="utf-8"><title>'.self::e($title)
            .'</title><style>'.self::CSS.'</style></head><body><div class="foot text">'
            .self::e(implode(' · ', array_filter([$company['address'], $company['phone'], $company['email'], $company['website']])))
            .'</div>'.$body.'</body></html>';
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
            ...$this->rateRows($document),
        ];

        return '<table class="totals">'.implode('', array_map(
            static fn (array $row): string => '<tr class="'.$row[0].'"><td>'.$row[1].'</td><td class="right">'.self::e($row[2]).'</td></tr>', $rows,
        )).'</table>';
    }

    /**
     * @param  array<string, mixed>  $document
     * @return list<array{string, string, string}>
     */
    private function rateRows(array $document): array
    {
        if ($document['rate'] === null) {
            return [];
        }

        return [
            ['', 'Tasa', 'RD$ '.preg_replace('/(\.[0-9]{2}[0-9]*?)0+$/', '$1', $document['rate']).' por '.$document['currency']],
            ['', 'Equivalente en pesos', self::money($document['total_pesos'], EntryDraft::LOCAL_CURRENCY)],
        ];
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
