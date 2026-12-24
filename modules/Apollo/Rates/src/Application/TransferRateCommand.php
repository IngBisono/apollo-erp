<?php

declare(strict_types=1);

namespace Apollo\Rates\Application;

use Apollo\Rates\Domain\TransferTerms;
use InvalidArgumentException;

final readonly class TransferRateCommand extends RateCommand
{
    /** @param bool $declaresAgeAmounts False when the client did not send the child and infant amounts. */
    public function __construct(
        string $id,
        string $operationId,
        int $expectedRevision,
        public TransferTerms $terms,
        public bool $declaresAgeAmounts = false,
    ) {
        parent::__construct($id, $operationId, $expectedRevision);
        if (! $declaresAgeAmounts && ($terms->childAmount !== null || $terms->infantAmount !== null)) {
            throw new InvalidArgumentException('Undeclared age amounts.');
        }
    }

    /** A client unaware of age amounts keeps the stored ones instead of erasing them. */
    public function resolvedTerms(?array $before): TransferTerms
    {
        return $this->declaresAgeAmounts || $before === null || $this->terms->chargeUnit !== 'person' ? $this->terms
            : $this->terms->withAgeAmounts($before['child_amount'], $before['infant_amount']);
    }

    /** Fields added after the first release only take part when used, so earlier operations keep their fingerprint. */
    protected function intent(): array
    {
        $fields = $this->terms->fields();
        if (! $this->terms->appliesBothDirections) {
            unset($fields['applies_both_directions']);
        }
        $undeclared = $this->terms->childAmount === null && $this->terms->infantAmount === null;
        if (! $this->declaresAgeAmounts || ($this->expectedRevision === 0 && $undeclared)) {
            unset($fields['child_amount'], $fields['infant_amount']);
        }

        return $fields;
    }
}
