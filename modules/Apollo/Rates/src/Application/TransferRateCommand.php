<?php

declare(strict_types=1);

namespace Apollo\Rates\Application;

use Apollo\Rates\Domain\TransferTerms;
use InvalidArgumentException;

final readonly class TransferRateCommand
{
    public function __construct(
        public string $id,
        public string $operationId,
        public int $expectedRevision,
        public TransferTerms $terms,
    ) {
        if (! TransferTerms::isId($id) || ! TransferTerms::isId($operationId) || $expectedRevision < 0
            || $expectedRevision >= 2147483647 || ($expectedRevision === 0 && $id !== $operationId)) {
            throw new InvalidArgumentException('Invalid transfer rate command.');
        }
    }

    public function fingerprint(): string
    {
        $fields = $this->terms->fields();
        if (! $this->terms->appliesBothDirections) {
            unset($fields['applies_both_directions']);
        }

        return hash('sha256', json_encode([$this->id, $this->expectedRevision, $fields], JSON_THROW_ON_ERROR));
    }
}
