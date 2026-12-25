<?php

declare(strict_types=1);

namespace Apollo\Platform\Documents;

use Dompdf\Adapter\CPDF;
use Dompdf\Dompdf;
use Dompdf\Options;
use LogicException;

/** The only class that knows dompdf. It never reads the network. Whoever writes the HTML escapes every value. */
final readonly class PdfPrinter
{
    public const LANGUAGE = 'es-DO';

    private const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];

    public function __construct(private string $cache) {}

    /** @param string $reference Printed next to the page numbers, which a single page does not need. */
    public function print(string $html, string $reference): string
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
        $dompdf->loadHtml($html, 'UTF-8');
        $dompdf->render();
        $canvas = $dompdf->getCanvas();
        if (! $canvas instanceof CPDF) {
            throw new LogicException('Documents need the bundled PDF backend.');
        }
        if ($canvas->get_page_count() > 1) {
            $font = $dompdf->getFontMetrics()->getFont('DejaVu Sans');
            $canvas->page_text(40, $canvas->get_height() - 20, $reference.' · Página {PAGE_NUM} de {PAGE_COUNT}', $font, 7, [0.32, 0.38, 0.43]);
        }
        $canvas->get_cpdf()->setPreferences('DisplayDocTitle', 1);

        return self::declareLanguage((string) $dompdf->output());
    }

    /** @param string $value Calendar date as YYYY-MM-DD. */
    public static function date(string $value): string
    {
        [$year, $month, $day] = array_map('intval', explode('-', $value));

        return $day.' '.self::MONTHS[$month - 1].' '.$year;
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
