<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

use InvalidArgumentException;

/** A branch expense paid immediately from cash or bank, with a receipt or an explicit reason for lacking one. */
final readonly class ExpenseDraft
{
    public const METHODS = ['cash', 'transfer'];

    public const CATEGORY_LABELS = [
        'vehicle_wash' => 'Lavado de vehículos',
        'souvenirs'    => 'Souvenirs',
        'fuel'         => 'Combustible',
        'tolls'        => 'Peajes',
        'parking'      => 'Estacionamiento',
        'other'        => 'Otros gastos',
    ];

    public const CATEGORIES = ['vehicle_wash', 'souvenirs', 'fuel', 'tolls', 'parking', 'other'];

    public TreasuryBox $box;

    public ?string $description;

    public string $recipient;

    public ?string $merchant;

    public ?string $receiptNumber;

    public ?string $noReceiptReason;

    public function __construct(
        string $branchId,
        public string $method,
        string $currency,
        public string $amount,
        public BusinessDate $date,
        public string $category,
        ?string $description,
        string $recipient,
        public ?string $reservationId,
        ?string $merchant,
        ?string $receiptNumber,
        ?string $noReceiptReason,
    ) {
        if (! in_array($method, self::METHODS, true) || ! in_array($category, self::CATEGORIES, true)) {
            throw new InvalidArgumentException('Invalid expense.');
        }
        $this->box = self::boxFor($branchId, $method, $currency);
        if (Cents::parse($amount) === 0) {
            throw new InvalidArgumentException('Invalid expense amount.');
        }
        $this->description = $description === null ? null : FinanceText::line($description, 200);
        if ($category === 'other' && $this->description === null) {
            throw new InvalidArgumentException('Description is required for other expenses.');
        }
        $this->recipient = FinanceText::line($recipient, 120);
        if ($reservationId !== null && ! FinanceText::isId($reservationId)) {
            throw new InvalidArgumentException('Invalid reservation.');
        }
        $this->merchant = $merchant === null ? null : FinanceText::line($merchant, 120);
        $this->receiptNumber = $receiptNumber === null ? null : FinanceText::line($receiptNumber, 60);
        $this->noReceiptReason = $noReceiptReason === null ? null : FinanceText::reason($noReceiptReason);
        $hasMerchant = $this->merchant !== null;
        $hasNumber = $this->receiptNumber !== null;
        $hasReason = $this->noReceiptReason !== null;
        if ($hasMerchant !== $hasNumber || $hasMerchant === $hasReason) {
            throw new InvalidArgumentException('Provide either merchant and receipt number or a reason without receipt.');
        }
        if ($hasMerchant && (FinanceText::key($this->merchant) === '' || FinanceText::key($this->receiptNumber) === '')) {
            throw new InvalidArgumentException('Invalid receipt.');
        }
    }

    public function accountRole(): string
    {
        return 'expense_'.$this->category;
    }

    public function entryDescription(): string
    {
        $base = 'Gasto: '.self::CATEGORY_LABELS[$this->category];

        return mb_substr($this->description !== null ? $base.' · '.$this->description : $base, 0, 200);
    }

    public function boxLabel(): string
    {
        return mb_substr(
            $this->merchant !== null
                ? $this->merchant.' · '.$this->receiptNumber
                : $this->recipient.' (sin comprobante)',
            0,
            200,
        );
    }

    public static function boxFor(string $branchId, string $method, string $currency): TreasuryBox
    {
        return new TreasuryBox($branchId, $method === 'cash' ? 'cash' : 'bank', $currency);
    }

    /** @return array<string, mixed> */
    public function fields(): array
    {
        return [
            'branch_id'         => $this->box->branchId,
            'method'            => $this->method,
            'currency'          => $this->box->currency,
            'amount'            => $this->amount,
            'expense_date'      => $this->date->value,
            'category'          => $this->category,
            'description'       => $this->description,
            'recipient'         => $this->recipient,
            'reservation_id'    => $this->reservationId,
            'merchant'          => $this->merchant,
            'receipt_number'    => $this->receiptNumber,
            'no_receipt_reason' => $this->noReceiptReason,
        ];
    }
}
