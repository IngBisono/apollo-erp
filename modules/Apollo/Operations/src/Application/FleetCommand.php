<?php

declare(strict_types=1);

namespace Apollo\Operations\Application;

use Apollo\Operations\Domain\FleetInput;
use Apollo\Operations\Domain\OperationText;
use InvalidArgumentException;

final readonly class FleetCommand
{
    public function __construct(
        public string $id,
        public string $operationId,
        public int $expectedRevision,
        public FleetInput $input,
    ) {
        if (! OperationText::isId($id) || ! OperationText::isId($operationId)
            || $expectedRevision < 0 || $expectedRevision >= 2147483647
            || ($expectedRevision === 0 && $id !== $operationId)) {
            throw new InvalidArgumentException('Invalid fleet command.');
        }
    }

    public function fingerprint(): string
    {
        return hash('sha256', json_encode([
            $this->input->kind()->value,
            $this->id,
            $this->expectedRevision,
            $this->input->toArray(),
        ], JSON_THROW_ON_ERROR));
    }
}
