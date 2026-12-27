<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

use InvalidArgumentException;
use stdClass;

/** What a person reads in the statement of a bank: its last day, its final balance and what the ledger does not have. */
final readonly class BankStatement
{
    private const MAX_ITEMS = 50;

    /** @param list<array{amount: string, reason: string}> $items Positive when the money entered the bank. They are only notes: nothing is posted. */
    public function __construct(public BusinessDate $date, public string $balance, public array $items = [])
    {
        if (abs(Cents::signed($balance)) >= 10 ** 14) {
            throw new InvalidArgumentException('Invalid balance.');
        }
    }

    /**
     * @param  array<mixed>  $items
     * @return list<array{amount: string, reason: string}>
     */
    public static function items(array $items): array
    {
        if (! array_is_list($items) || count($items) > self::MAX_ITEMS) {
            throw new InvalidArgumentException('Invalid items.');
        }

        return array_map(static function (mixed $item): array {
            $fields = $item instanceof stdClass ? (array) $item : [];
            ksort($fields);
            if (array_keys($fields) !== ['amount', 'reason'] || ! is_string($fields['amount']) || ! is_string($fields['reason'])) {
                throw new InvalidArgumentException('Invalid item.');
            }
            $cents = Cents::signed($fields['amount']);
            if ($cents === 0 || Cents::format($cents) !== $fields['amount']) {
                throw new InvalidArgumentException('Invalid item.');
            }
            // The same limit as any other amount.
            Cents::parse(ltrim($fields['amount'], '-'));

            return ['amount' => $fields['amount'], 'reason' => FinanceText::line($fields['reason'], 200)];
        }, $items);
    }
}
