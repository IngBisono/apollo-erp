<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

use InvalidArgumentException;
use stdClass;

/** A proposed distribution. A retry in another order has exactly the same intent and lock order. */
final readonly class SupplierPaymentDraft
{
    public TreasuryBox $box;

    public ?string $reference;

    /** @var list<array{invoice_id: string, amount: string}> */
    public array $allocations;

    /** @param  array<mixed>  $allocations  Unvalidated items from the payment request. */
    public function __construct(
        public string $supplierId,
        string $branchId,
        string $currency,
        public string $method,
        public BusinessDate $date,
        public string $amount,
        ?string $reference,
        array $allocations,
    ) {
        $this->box = new TreasuryBox($branchId, $method === 'cash' ? 'cash' : 'bank', $currency);
        $this->reference = $reference === null ? null : FinanceText::line($reference, 120);
        $left = Cents::parse($amount);
        if (! FinanceText::isId($supplierId) || $left === 0 || ! in_array($method, ['cash', 'transfer'], true)
            || ($method !== 'cash' && $this->reference === null) || FinanceText::isCardNumber($this->reference ?? '')
            || ! array_is_list($allocations) || count($allocations) > 50) {
            throw new InvalidArgumentException('Invalid supplier payment.');
        }
        $byInvoice = [];
        foreach ($allocations as $item) {
            if (! $item instanceof stdClass || count((array) $item) !== 2 || ! is_string($item->invoice_id ?? null)
                || ! FinanceText::isId($item->invoice_id) || isset($byInvoice[$item->invoice_id])
                || ! is_string($item->amount ?? null) || ($cents = Cents::parse($item->amount)) === 0 || $cents > $left) {
                throw new InvalidArgumentException('Invalid distribution of the payment.');
            }
            $left -= $cents;
            $byInvoice[$item->invoice_id] = ['invoice_id' => $item->invoice_id, 'amount' => $item->amount];
        }
        ksort($byInvoice);
        $this->allocations = array_values($byInvoice);
    }

    public function fields(): array
    {
        return ['supplier_id' => $this->supplierId, 'branch_id' => $this->box->branchId, 'currency' => $this->box->currency,
            'method'          => $this->method, 'payment_date' => $this->date->value, 'amount' => $this->amount, 'reference' => $this->reference];
    }
}
