<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

use InvalidArgumentException;
use stdClass;

/**
 * What a person copies from the document of a supplier: its number, its day and what it charges for each service. The
 * cost revision and the no-show of every line are the ones that the person was reading.
 *
 * @phpstan-type RequestedLine array{service_id: string, amount: string, cost_revision: int, no_show: bool}
 */
final readonly class SupplierInvoiceRequest
{
    public const MAX_SERVICES = 1000;

    public ?string $number;

    public ?string $reason;

    /**
     * @param  ?string  $number  Null when the supplier gave no document.
     * @param  list<RequestedLine>  $lines
     * @param  ?string  $reason  Why a second person should accept it when it is not what was agreed.
     */
    public function __construct(
        public string $supplierId,
        ?string $number,
        public BusinessDate $date,
        public string $currency,
        public string $total,
        public array $lines,
        ?string $reason,
    ) {
        if (! FinanceText::isId($supplierId) || ! in_array($currency, EntryDraft::CURRENCIES, true) || Cents::parse($total) === 0) {
            throw new InvalidArgumentException('Invalid supplier invoice.');
        }
        $this->number = $number === null ? null : FinanceText::line($number, 60);
        $this->reason = $reason === null ? null : self::reason($reason);
        if ($this->number !== null && self::key($this->number) === '') {
            throw new InvalidArgumentException('Invalid number.');
        }
    }

    public static function reason(string $reason): string
    {
        // Format characters alone must not justify a difference or a void.
        return FinanceText::line(preg_replace('/\p{Cf}/u', '', $reason) ?? '', 500);
    }

    /** The same number whatever its capitals, its spaces or its invisible characters. */
    public static function key(string $number): string
    {
        return mb_strtoupper((string) preg_replace('/[\s\p{Z}\p{Cf}]+/u', '', $number));
    }

    /**
     * @param  array<mixed>  $lines
     * @return list<RequestedLine> In one order, so the same selection is the same request.
     */
    public static function lines(array $lines): array
    {
        if ($lines === [] || ! array_is_list($lines) || count($lines) > self::MAX_SERVICES) {
            throw new InvalidArgumentException('Invalid lines.');
        }
        $read = [];
        foreach ($lines as $line) {
            $fields = $line instanceof stdClass ? (array) $line : [];
            ksort($fields);
            if (array_keys($fields) !== ['amount', 'cost_revision', 'no_show', 'service_id'] || ! is_string($fields['service_id']) || ! FinanceText::isId($fields['service_id'])
                || ! is_string($fields['amount']) || ! is_int($fields['cost_revision']) || $fields['cost_revision'] < 1 || $fields['cost_revision'] > 2_147_483_647
                || ! is_bool($fields['no_show']) || isset($read[$fields['service_id']])) {
                throw new InvalidArgumentException('Invalid line.');
            }
            Cents::parse($fields['amount']);
            $read[$fields['service_id']] = ['service_id' => $fields['service_id'], 'amount' => $fields['amount'], 'cost_revision' => $fields['cost_revision'], 'no_show' => $fields['no_show']];
        }
        ksort($read);

        return array_values($read);
    }

    /** @return array<string, mixed> */
    public function fields(): array
    {
        return ['supplier_id' => $this->supplierId, 'number' => $this->number, 'invoice_date' => $this->date->value, 'currency' => $this->currency,
            'total_amount'    => $this->total, 'lines' => $this->lines, 'reason' => $this->reason];
    }
}
