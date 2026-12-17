<?php

declare(strict_types=1);

namespace Apollo\Parties\Domain;

enum PartyKind: string
{
    case Agency = 'agencies';
    case Contact = 'contacts';
    case Supplier = 'suppliers';

    /** @return non-empty-list<string> */
    public function readCapabilities(): array
    {
        return $this === self::Supplier
            ? ['operations.view', 'finance.view', 'configuration.manage']
            : ['reservations.view', 'sales.view', 'finance.view', 'configuration.manage'];
    }
}
