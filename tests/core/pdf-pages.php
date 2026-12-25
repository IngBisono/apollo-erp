<?php

declare(strict_types=1);

/** @return list<string> The text of every page, from the UTF-16 strings that dompdf writes. */
function pdfPages(string $pdf): array
{
    check(str_starts_with($pdf, '%PDF-'), 'A PDF is expected');
    preg_match_all('~<<([^\n]*(?:\n(?!stream)[^\n]*)*)\nstream\r?\n(.*?)\nendstream~s', $pdf, $streams, PREG_SET_ORDER);
    $pages = [];
    foreach ($streams as [, $header, $stream]) {
        $content = str_contains($header, '/FlateDecode') ? (string) @gzuncompress($stream) : $stream;
        if (preg_match_all('/\[\(((?:\\\\.|[^\\\\)])*)\)\] TJ/s', $content, $texts) > 0) {
            $pages[] = implode(' ', array_map(static fn (string $text): string => mb_convert_encoding(
                strtr($text, ['\\\\' => '\\', '\\(' => '(', '\\)' => ')', '\\n' => "\n", '\\r' => "\r", '\\t' => "\t", '\\b' => "\x08", '\\f' => "\f"]),
                'UTF-8',
                'UTF-16BE',
            ), $texts[1]));
        }
    }

    return $pages;
}
