<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

use InvalidArgumentException;

/**
 * Validated filters and RFC 4180 CSV formatting for exporting posted ledger lines.
 * Neutralizes spreadsheet formulas on text cells while keeping negative amounts numeric.
 */
final readonly class EntriesExport
{
    public const MAX_DAYS = 366;

    public const MAX_LINES = 50_000;

    public const BOM = "\xEF\xBB\xBF";

    public const HEADERS = [
        'Número',
        'Fecha',
        'Diario',
        'Sucursal',
        'Descripción',
        'Código de cuenta',
        'Nombre de cuenta',
        'Etiqueta',
        'Débito',
        'Crédito',
        'Moneda',
        'Importe en su moneda',
        'Tasa',
    ];

    public const JOURNALS = [
        'sales'               => 'Ventas',
        'purchases'           => 'Compras',
        'general'             => 'Diario general',
        'credit_notes'        => 'Notas de crédito',
        'exchange_difference' => 'Diferencia de cambio',
        'cash_dop'            => 'Caja en pesos',
        'cash_usd'            => 'Caja en dólares',
        'bank_dop'            => 'Banco en pesos',
        'bank_usd'            => 'Banco en dólares',
    ];

    public BusinessDate $fromDate;

    public BusinessDate $toDate;

    public string $from;

    public string $to;

    public ?string $journal;

    public function __construct(string $from, string $to, ?string $journal = null)
    {
        $this->fromDate = BusinessDate::on($from);
        $this->toDate = BusinessDate::on($to);
        $days = intdiv((int) strtotime($this->toDate->value.' UTC') - (int) strtotime($this->fromDate->value.' UTC'), 86400) + 1;
        if ($days < 1 || $days > self::MAX_DAYS) {
            throw new InvalidArgumentException('Invalid export date range.');
        }
        if ($journal !== null && ! FinanceText::isRole($journal)) {
            throw new InvalidArgumentException('Invalid journal.');
        }
        $this->from = $this->fromDate->value;
        $this->to = $this->toDate->value;
        $this->journal = $journal;
    }

    public static function filename(string $from, string $to, ?string $journal = null): string
    {
        return 'asientos-'.$from.'-'.$to.($journal !== null ? '-'.$journal : '').'.csv';
    }

    public static function csvHeader(): string
    {
        return self::BOM.self::csvRow(self::HEADERS);
    }

    /**
     * @param  array{number: string, entry_date: string, journal: string, branch_id: ?string, description: string, account_code: ?string, account_name: string, label: string, debit: string, credit: string, currency: string, amount: string, rate: ?string}  $row
     */
    public static function csvLine(array $row): string
    {
        $journal = self::JOURNALS[$row['journal']] ?? $row['journal'];

        return self::csvRow([
            self::safeText($row['number']),
            self::safeText($row['entry_date']),
            self::safeText($journal),
            self::safeText($row['branch_id'] ?? ''),
            self::safeText($row['description']),
            self::safeText($row['account_code'] ?? ''),
            self::safeText($row['account_name']),
            self::safeText($row['label']),
            $row['debit'],
            $row['credit'],
            self::safeText($row['currency']),
            $row['amount'],
            $row['rate'] ?? '',
        ]);
    }

    /** Some spreadsheets trim leading blanks before reading a formula, so they do not hide it here. */
    public static function safeText(string $value): string
    {
        if (preg_match('/\A(?:[\t\r\n]|[\x00-\x20]*[=+\-@])/', $value) === 1) {
            return "'".$value;
        }

        return $value;
    }

    /** @param list<string> $cells */
    private static function csvRow(array $cells): string
    {
        return implode(',', array_map(static function (string $cell): string {
            if (strpbrk($cell, ",\"\r\n") !== false) {
                return '"'.str_replace('"', '""', $cell).'"';
            }

            return $cell;
        }, $cells))."\r\n";
    }
}
