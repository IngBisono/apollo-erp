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
            ? ['reservations.view', 'reservations.write', 'operations.view', 'operations.dispatch', 'finance.view', 'configuration.manage']
            : ['reservations.view', 'sales.view', 'finance.view', 'configuration.manage'];
    }

    /** @return non-empty-list<string> */
    public function createCapabilities(): array
    {
        return $this === self::Supplier
            ? ['operations.dispatch', 'configuration.manage']
            : ['configuration.manage'];
    }

    /** @return non-empty-list<string> */
    public function reviseCapabilities(): array
    {
        return $this === self::Supplier
            ? ['reservations.write', 'operations.dispatch', 'configuration.manage']
            : ['configuration.manage'];
    }

    /** @return non-empty-list<string> */
    public function activationCapabilities(): array
    {
        return $this === self::Supplier
            ? ['operations.dispatch', 'configuration.manage']
            : ['configuration.manage'];
    }
}
