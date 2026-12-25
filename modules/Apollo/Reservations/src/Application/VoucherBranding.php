<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

interface VoucherBranding
{
    /** @return array{trade_name: string, legal_name: string, tax_id: string, address: string, phone: string, email: string, website: string} */
    public function company(): array;

    /** @param 'transfer'|'excursion' $type @return list<string> */
    public function instructions(string $type): array;

    /** PNG bytes, or null without a usable logo. */
    public function logo(): ?string;
}
