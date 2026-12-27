<?php

declare(strict_types=1);

namespace Apollo\Rates\Application;

use Apollo\Parties\Contracts\SupplierDirectory;
use Apollo\Rates\Domain\ExcursionTerms;
use Apollo\Rates\Domain\SupplierTerms;
use Apollo\Rates\Domain\TransferTerms;

/** Only a current supplier of the service agrees new prices. Its rates outlive it and can still be withdrawn. */
final readonly class SupplierReferences
{
    public function __construct(private SupplierDirectory $suppliers) {}

    /** @param SupplierTerms<TransferTerms|ExcursionTerms> $terms */
    public function accepts(string $operator, SupplierTerms $terms, ?array $before): bool
    {
        if (! $terms->service->active && $before !== null && $before['supplier_id'] === $terms->supplierId) {
            return true;
        }
        $supplier = $this->suppliers->supplier($operator, $terms->supplierId);

        return $supplier !== null && $supplier['available']
            && in_array($terms->service instanceof TransferTerms ? 'transport' : 'excursion', $supplier['services'], true);
    }
}
