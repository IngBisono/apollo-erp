<?php

declare(strict_types=1);

namespace Apollo\Parties\Domain;

use InvalidArgumentException;

final readonly class PartnerDetails
{
    public ?string $taxId;

    public function __construct(public string $name, ?string $taxId, public ?string $email, public ?string $phone)
    {
        $this->taxId = self::normalizeTaxId($taxId);
        if (preg_match('/[^\s\p{Z}\p{M}]/u', $name) !== 1 || $this->taxId === '') {
            throw new InvalidArgumentException('Invalid canonical partner details.');
        }
    }

    public static function normalizeTaxId(?string $taxId): ?string
    {
        return $taxId === null ? null : preg_replace('/[^A-Z0-9]/', '', strtoupper($taxId));
    }

    public function fields(PartyKind $kind): array
    {
        return ['name' => $this->name, 'email' => $this->email, 'phone' => $this->phone,
            ...($kind === PartyKind::Contact ? [] : ['tax_id' => $this->taxId])];
    }
}
