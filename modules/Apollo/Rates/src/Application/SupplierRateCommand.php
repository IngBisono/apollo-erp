<?php

declare(strict_types=1);

namespace Apollo\Rates\Application;

use Apollo\Rates\Domain\ExcursionTerms;
use Apollo\Rates\Domain\SupplierTerms;
use Apollo\Rates\Domain\TransferTerms;

/** @template-covariant T of TransferTerms|ExcursionTerms */
final readonly class SupplierRateCommand extends RateCommand
{
    /** @param SupplierTerms<T> $terms */
    public function __construct(string $id, string $operationId, int $expectedRevision, public SupplierTerms $terms)
    {
        parent::__construct($id, $operationId, $expectedRevision);
    }

    protected function intent(): array
    {
        return $this->terms->fields();
    }
}
