<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

use InvalidArgumentException;

/** Money received from one customer, before it reaches the ledger. Cash goes to a cash box and the rest to a bank. */
final readonly class ReceiptDraft
{
    public const METHODS = ['cash', 'transfer', 'terminal'];

    public const ADVANCES = 'customer_advances';

    public ?string $reference;

    /** One of the two identifies the customer: an agency, or the reservation of a direct sale. */
    public function __construct(
        public ?string $agencyId,
        public ?string $reservationId,
        public string $branchId,
        public string $method,
        public string $currency,
        public string $amount,
        public BusinessDate $date,
        ?string $reference,
    ) {
        if (($agencyId === null) === ($reservationId === null) || ! FinanceText::isId($agencyId ?? $reservationId ?? '') || ! FinanceText::isBranch($branchId)
            || ! in_array($method, self::METHODS, true) || ! in_array($currency, EntryDraft::CURRENCIES, true) || Cents::parse($amount) === 0) {
            throw new InvalidArgumentException('Invalid receipt.');
        }
        $this->reference = $reference === null ? null : FinanceText::line($reference, 120);
        // Without it a transfer or a terminal payment could not be found in the bank.
        if (($this->reference === null && $method !== 'cash') || self::isCardNumber($this->reference ?? '')) {
            throw new InvalidArgumentException('Invalid reference.');
        }
    }

    /** Role of the account and of the journal that receive the money. */
    public static function box(string $method, string $currency): string
    {
        return ($method === 'cash' ? 'cash_' : 'bank_').strtolower($currency);
    }

    /** @return list<string> */
    public static function boxes(): array
    {
        $boxes = [];
        foreach (self::METHODS as $method) {
            foreach (EntryDraft::CURRENCIES as $currency) {
                $boxes[] = self::box($method, $currency);
            }
        }

        return array_values(array_unique($boxes));
    }

    /** @return array<string, ?string> */
    public function fields(): array
    {
        return ['agency_id' => $this->agencyId, 'reservation_id' => $this->reservationId, 'branch_id' => $this->branchId, 'method' => $this->method,
            'currency'      => $this->currency, 'amount' => $this->amount, 'receipt_date' => $this->date->value, 'reference' => $this->reference];
    }

    /** A whole card number must never be kept: thirteen to nineteen digits of a card network that satisfy its check digit. */
    private static function isCardNumber(string $reference): bool
    {
        preg_match_all('/(?<!\d)[3-6](?:[ -]?\d){12,18}(?!\d)/', $reference, $matches);
        foreach ($matches[0] as $candidate) {
            $sum = 0;
            foreach (array_reverse(str_split((string) preg_replace('/\D/', '', $candidate))) as $index => $digit) {
                $value = (int) $digit * ($index % 2 === 0 ? 1 : 2);
                $sum += $value > 9 ? $value - 9 : $value;
            }
            if ($sum % 10 === 0) {
                return true;
            }
        }

        return false;
    }
}
