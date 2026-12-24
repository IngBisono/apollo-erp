<?php

declare(strict_types=1);

namespace Apollo\Reservations\Infrastructure;

use Apollo\Reservations\Application\VoucherRenderer;
use Apollo\Reservations\Domain\ReservationText;
use DateTimeImmutable;
use DateTimeZone;
use Dompdf\Adapter\CPDF;
use Dompdf\Dompdf;
use Dompdf\Options;
use Locale;
use LogicException;

/** The only class that knows dompdf. It never reads the network and every value is escaped. */
final readonly class DompdfVoucherRenderer implements VoucherRenderer
{
    private const LANGUAGE = 'es-DO';

    private const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];

    /** Longer lists leave the column and get their own section, which may continue on another page. */
    private const MEMBERS_IN_COLUMN = 120;

    private const KINDS = [
        'arrival'   => ['✈ Llegada', 'arrival', 'Fecha y hora de llegada'],
        'departure' => ['✈ Salida', 'departure', 'Fecha y hora de recogida'],
        'interport' => ['Entre puertos', 'other', 'Fecha y hora del servicio'],
        'local'     => ['Local', 'other', 'Fecha y hora de recogida'],
    ];

    private const MODES = ['private' => 'Privado', 'shared' => 'Compartido'];

    private const CSS = <<<'CSS'
        @page { margin: 30pt 40pt 52pt; }
        body { font-family: "DejaVu Sans", sans-serif; font-size: 8.5pt; line-height: 1.3; color: #1f2933; }
        table { width: 100%; border-collapse: collapse; table-layout: fixed; }
        td { padding: 0; vertical-align: top; }
        p { margin: 0 0 3pt; }
        h1, h2 { margin: 0; font-weight: bold; }
        h1 { font-size: 15pt; }
        h2 { margin-bottom: 5pt; padding: 2pt; background: #eceff2; font-size: 9pt; text-align: center; }
        img { max-width: 150pt; max-height: 76pt; }
        .text { overflow-wrap: break-word; word-wrap: break-word; }
        .right { text-align: right; }
        .head { border-bottom: 1pt solid #9aa5b1; margin-bottom: 10pt; }
        .head td { padding-bottom: 8pt; vertical-align: middle; }
        .trade { font-size: 12pt; font-weight: bold; }
        .code { color: #1d4f7c; font-size: 13pt; font-weight: bold; }
        .band { margin: 8pt 0 0; padding: 5pt; background: #1d4f7c; color: #ffffff; font-size: 11pt; font-weight: bold; text-align: center; }
        .section { margin-top: 7pt; }
        .whole { page-break-inside: avoid; }
        .data td { padding: 0 8pt 5pt 0; }
        .label { display: block; color: #52606d; font-size: 7pt; }
        .value { display: block; font-weight: bold; }
        .route { margin-bottom: 7pt; padding: 6pt 8pt 0; border: 0.75pt solid #cbd2d9; page-break-inside: avoid; }
        .route-title { margin-bottom: 5pt; }
        .tag { padding: 1pt 5pt; color: #ffffff; font-size: 7.5pt; font-weight: bold; }
        .arrival { background: #1f6f43; }
        .departure { background: #8a5a00; }
        .other { background: #52606d; }
        .mode { padding: 1pt 5pt; border: 0.75pt solid #9aa5b1; font-size: 7.5pt; }
        .arrow { width: 8%; text-align: center; color: #52606d; font-size: 11pt; }
        td.end { width: 46%; }
        .place { font-size: 9.5pt; font-weight: bold; }
        .zone { color: #52606d; font-size: 7.5pt; }
        .members td { padding: 0 8pt 3pt 0; page-break-inside: avoid; }
        .foot { position: fixed; bottom: -34pt; left: 0; right: 0; border-top: 0.75pt solid #cbd2d9; padding-top: 4pt; color: #52606d; font-size: 7pt; text-align: center; }
        CSS;

    public function __construct(private string $cache) {}

    public function render(array $voucher, ?string $logo): string
    {
        $dompdf = new Dompdf(new Options([
            'defaultPaperSize'     => 'letter',
            'defaultFont'          => 'DejaVu Sans',
            'isPhpEnabled'         => false,
            'isJavascriptEnabled'  => false,
            'isRemoteEnabled'      => false,
            'allowedProtocols'     => ['data://'],
            'chroot'               => [],
            'tempDir'              => $this->cache,
            'fontCache'            => $this->cache,
        ]));
        $dompdf->loadHtml($this->html($voucher, $logo), 'UTF-8');
        $dompdf->render();
        $canvas = $dompdf->getCanvas();
        if (! $canvas instanceof CPDF) {
            throw new LogicException('The voucher needs the bundled PDF backend.');
        }
        if ($canvas->get_page_count() > 1) {
            $font = $dompdf->getFontMetrics()->getFont('DejaVu Sans');
            $canvas->page_text(40, $canvas->get_height() - 20, $voucher['code'].' · Página {PAGE_NUM} de {PAGE_COUNT}', $font, 7, [0.32, 0.38, 0.43]);
        }
        $canvas->get_cpdf()->setPreferences('DisplayDocTitle', 1);

        return self::declareLanguage((string) $dompdf->output());
    }

    /** @param array<string, mixed> $voucher */
    private function html(array $voucher, ?string $logo): string
    {
        $company = $voucher['company'];
        $transfer = $voucher['type'] === 'transfer';
        $title = 'Reserva de '.($transfer ? 'Traslado' : 'Excursión');
        $listed = mb_strlen(implode(', ', $voucher['members'])) > self::MEMBERS_IN_COLUMN;

        $header = '<table class="head"><tr><td>'
            .($logo === null ? '' : '<img alt="'.self::e($company['trade_name']).'" src="data:image/png;base64,'.base64_encode($logo).'">')
            .'</td><td class="right text"><div class="trade">'.self::e($company['trade_name']).'</div><div>'.self::e($company['legal_name'])
            .'</div><div>RNC: '.self::e($company['tax_id']).'</div></td></tr></table>'
            .'<table><tr><td><h1>'.$title.'</h1><div class="code">'.self::e($voucher['code']).'</div></td><td class="right text"><div>Por: '
            .self::e($voucher['created_by_name'] ?? '—').'</div><div>'.self::instant($voucher['created_at']).'</div><div class="zone">Revisión '
            .$voucher['revision'].'</div></td></tr></table>';
        $customer = self::section('Datos del cliente', self::columns([
            ['Titular', $voucher['holder_name']],
            ['Teléfono', $voucher['holder_phone']],
            ['Correo', $voucher['holder_email']],
            ['Pasajeros', "{$voucher['adults']} Adulto · {$voucher['children']} Niño · {$voucher['infants']} Infante"],
            ['Idiomas', $voucher['language'] === null ? null : self::language($voucher['language'])],
            ['Miembros', $listed ? count($voucher['members']).' nombres, en la lista al final' : implode(', ', $voucher['members'])],
            ['Reserva vía', $voucher['agency_name']],
            ['Referencia', $voucher['agency_reference']],
        ], 3));

        $service = $transfer ? $customer.$this->routes($voucher['routes']) : $this->excursion($voucher['excursion'], $customer);

        return '<!DOCTYPE html><html lang="'.self::LANGUAGE.'"><head><meta charset="utf-8"><title>'.self::e($title.' '.$voucher['code'])
            .'</title><style>'.self::CSS.'</style></head><body><div class="foot text">'
            .self::e(implode(' · ', array_filter([$company['address'], $company['phone'], $company['email'], $company['website']])))
            .'</div>'.$header.$service.$this->guidance($voucher).($listed ? $this->members($voucher['members']) : '').'</body></html>';
    }

    /** @param list<array<string, mixed>> $routes */
    private function routes(array $routes): string
    {
        $cards = array_map(static function (int $index, array $route): string {
            [$kind, $class, $schedule] = self::KINDS[$route['kind']];
            $details = [[$schedule, self::instant($route['scheduled_at'])]];
            if ($route['kind'] === 'departure') {
                $details[] = ['Fecha y hora de salida del vuelo', $route['flight_departure_at'] === null ? null : self::instant($route['flight_departure_at'])];
            }
            $details[] = ['Vuelo', $route['flight']];
            $place = static fn (string $end): string => '<td class="end text"><div class="place">'.self::e($route[$end.'_name'] ?? '—')
                .'</div><div class="zone">'.self::e($route[$end.'_zone_name'] ?? '—').'</div></td>';

            return '<div class="route"><div class="route-title"><strong>'.($index + 1).'</strong> &nbsp;<span class="tag '.$class.'">'.$kind
                .'</span> &nbsp;<span class="mode">'.self::MODES[$route['mode']].'</span></div><table class="data"><tr>'.$place('origin')
                .'<td class="arrow">→</td>'.$place('destination').'</tr></table>'.self::columns($details, 3).'</div>';
        }, array_keys($routes), $routes);

        // The heading travels with the first card so it is never left alone at the bottom of a page.
        return '<div class="section"><div class="whole"><h2>Rutas ('.count($routes).')</h2>'.array_shift($cards).'</div>'.implode('', $cards).'</div>';
    }

    /** @param array<string, mixed> $excursion */
    private function excursion(array $excursion, string $customer): string
    {
        $pickup = $excursion['pickup'];

        return '<div class="band text">'.self::e($excursion['excursion_name']).'</div>'
            .self::section('Recogida', self::columns([
                ['Fecha', self::date($excursion['service_date'])],
                ['Horario', $pickup['time'] ?? "{$excursion['shift_name']} · {$excursion['shift_time']}"],
                ['Lugar de recogida', $pickup['location']],
                ['Zona', $pickup['zone_name']],
            ], 4).($pickup['instructions'] === null ? '' : self::columns([['Instrucciones de recogida', $pickup['instructions']]], 1)))
            .$customer
            .self::section('Datos del vendedor', self::columns([
                ['Representante', $excursion['seller']['representative_name']],
                ['N.º de ticket', $excursion['seller']['ticket_number']],
            ], 3));
    }

    /** @param list<string> $members */
    private function members(array $members): string
    {
        $rows = array_map(static fn (array $row): string => '<tr>'.implode('', array_map(
            static fn (?string $name): string => '<td class="text">'.self::e($name ?? '').'</td>', array_pad($row, 3, null),
        )).'</tr>', array_chunk($members, 3));
        $first = array_splice($rows, 0, 3);

        return '<div class="section"><div class="whole"><h2>Miembros ('.count($members).')</h2><table class="members">'.implode('', $first)
            .'</table></div><table class="members">'.implode('', $rows).'</table></div>';
    }

    /** @param array<string, mixed> $voucher */
    private function guidance(array $voucher): string
    {
        $paragraphs = implode('', array_map(static fn (string $line): string => '<p class="text">'.self::e($line).'</p>', $voucher['instructions']));
        $notes = $voucher['public_notes'];

        return self::section('Indicaciones', $paragraphs)
            .($notes === null || trim($notes) === '' ? '' : self::section('Notas', '<p class="text">'.nl2br(self::e($notes)).'</p>'));
    }

    private static function section(string $title, string $body): string
    {
        return '<div class="section whole"><h2>'.$title.'</h2>'.$body.'</div>';
    }

    /** @param list<array{string, ?string}> $fields */
    private static function columns(array $fields, int $columns): string
    {
        $rows = array_map(static fn (array $row): string => '<tr>'.implode('', array_map(
            static fn (?array $field): string => $field === null ? '<td></td>'
                : '<td class="text"><span class="label">'.$field[0].'</span><span class="value">'.nl2br(self::e(($field[1] ?? '') === '' ? '—' : $field[1])).'</span></td>',
            array_pad($row, $columns, null),
        )).'</tr>', array_chunk($fields, $columns));

        return '<table class="data">'.implode('', $rows).'</table>';
    }

    private static function e(string $value): string
    {
        return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    }

    private static function instant(string $value): string
    {
        $instant = (new DateTimeImmutable($value))->setTimezone(new DateTimeZone(ReservationText::BUSINESS_TIMEZONE));

        return self::date($instant->format('Y-m-d')).' · '.$instant->format('H:i');
    }

    private static function date(string $value): string
    {
        [$year, $month, $day] = array_map('intval', explode('-', $value));

        return $day.' '.self::MONTHS[$month - 1].' '.$year;
    }

    private static function language(string $code): string
    {
        $name = (string) Locale::getDisplayLanguage($code, 'es');

        return mb_strtoupper(mb_substr($name, 0, 1)).mb_substr($name, 1);
    }

    /** Dompdf cannot declare the document language, so an incremental update adds it to the catalog. */
    private static function declareLanguage(string $pdf): string
    {
        if (preg_match('~\n(\d+) 0 obj\n(<< /Type /Catalog.*?>>)\nendobj~s', $pdf, $catalog) !== 1
            || preg_match('~trailer\n<<(.*?)>>\nstartxref\n(\d+)\n%%EOF\s*$~s', $pdf, $trailer) !== 1) {
            throw new LogicException('Unexpected PDF structure.');
        }
        $pdf = rtrim($pdf)."\n";
        $object = strlen($pdf);
        $pdf .= "{$catalog[1]} 0 obj\n".substr_replace($catalog[2], '/Lang ('.self::LANGUAGE.') ', 3, 0)."\nendobj\n";
        $table = strlen($pdf);

        return $pdf."xref\n{$catalog[1]} 1\n".sprintf('%010d 00000 n ', $object)."\ntrailer\n<<{$trailer[1]}\n/Prev {$trailer[2]}\n>>\nstartxref\n{$table}\n%%EOF\n";
    }
}
