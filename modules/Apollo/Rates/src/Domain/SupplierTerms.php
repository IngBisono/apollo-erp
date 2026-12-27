<?php

declare(strict_types=1);

namespace Apollo\Rates\Domain;

use InvalidArgumentException;

/**
 * What a supplier charges for a service: the terms of a sale rate with the supplier in place of the agency.
 *
 * @template-covariant T of TransferTerms|ExcursionTerms
 */
final readonly class SupplierTerms
{
    /** A cost ends up in the ledger, which only admits these currencies. */
    public const CURRENCIES = ['USD', 'DOP'];

    /** @param T $service */
    public function __construct(public string $supplierId, public TransferTerms|ExcursionTerms $service)
    {
        if (! TransferTerms::isId($supplierId) || $service->agencyId !== null || ! in_array($service->currency, self::CURRENCIES, true)) {
            throw new InvalidArgumentException('Invalid supplier rate terms.');
        }
    }

    /** @return array<string, string|int|bool|null> */
    public function fields(): array
    {
        return ['supplier_id' => $this->supplierId, ...array_diff_key($this->service->fields(), ['agency_id' => null])];
    }
}
