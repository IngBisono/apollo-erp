<?php

declare(strict_types=1);

namespace Apollo\Rates\Application;

use Apollo\Rates\Domain\TransferTerms;
use InvalidArgumentException;

abstract readonly class RateCommand
{
    public function __construct(
        public string $id,
        public string $operationId,
        public int $expectedRevision,
    ) {
        if (! TransferTerms::isId($id) || ! TransferTerms::isId($operationId) || $expectedRevision < 0
            || $expectedRevision >= 2147483647 || ($expectedRevision === 0 && $id !== $operationId)) {
            throw new InvalidArgumentException('Invalid rate command.');
        }
    }

    public function fingerprint(): string
    {
        return hash('sha256', json_encode([$this->id, $this->expectedRevision, $this->intent()], JSON_THROW_ON_ERROR));
    }

    /** @return array<string, mixed> */
    abstract protected function intent(): array;
}
