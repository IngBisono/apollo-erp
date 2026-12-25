<?php

declare(strict_types=1);

namespace Apollo\Reservations\Domain;

/** Company details and guidance texts of a voucher. {phone} is the only marker of the texts. */
final readonly class VoucherBrand
{
    /** Longest value of each printed detail. */
    public const COMPANY = ['trade_name' => 80, 'legal_name' => 120, 'tax_id' => 40, 'address' => 200, 'phone' => 40, 'email' => 160, 'website' => 120];

    private const OPTIONAL = ['address', 'email', 'website'];

    public const TYPES = ['transfer', 'excursion'];

    /** Guidance is never split between pages: together these limits always fit in one. */
    public const MAX_LINES = 12;

    public const MAX_LINE_LENGTH = 300;

    /**
     * @param  array<string, string>  $company
     * @param  array<string, list<string>>  $instructions  By reservation type, with their markers.
     */
    public function __construct(public array $company, public array $instructions) {}

    /** @param 'transfer'|'excursion' $type @return list<string> */
    public function guidance(string $type): array
    {
        return str_replace('{phone}', $this->company['phone'], $this->instructions[$type]);
    }

    /** The first detail that cannot be printed, or null. */
    public function invalidField(): ?string
    {
        foreach (self::COMPANY as $field => $length) {
            $value = $this->company[$field];
            if ($value === '' ? ! in_array($field, self::OPTIONAL, true) : ! ReservationText::isVisibleLine($value, $length)) {
                return 'company.'.$field;
            }
        }
        if ($this->company['email'] !== '' && filter_var($this->company['email'], FILTER_VALIDATE_EMAIL) === false) {
            return 'company.email';
        }
        foreach (self::TYPES as $type) {
            $lines = $this->instructions[$type];
            if ($lines === [] || count($lines) > self::MAX_LINES) {
                return 'instructions.'.$type;
            }
            foreach ($lines as $line) {
                if (! ReservationText::isVisibleLine($line, self::MAX_LINE_LENGTH) || strpbrk(str_replace('{phone}', '', $line), '{}') !== false) {
                    return 'instructions.'.$type;
                }
            }
        }

        return null;
    }
}
