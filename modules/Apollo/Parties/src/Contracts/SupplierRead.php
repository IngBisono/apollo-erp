<?php

declare(strict_types=1);

namespace Apollo\Parties\Contracts;

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\OperatorAccess;

final readonly class SupplierRead
{
    public const CAPABILITIES = ['reservations.view', 'reservations.write', 'operations.view', 'operations.dispatch', 'finance.view', 'configuration.manage'];

    public function __construct(private OperatorAccess $access) {}

    public function allowed(): bool
    {
        try {
            $this->access->authorizeAny(self::CAPABILITIES);

            return true;
        } catch (AccessDenied) {
            return false;
        }
    }
}
