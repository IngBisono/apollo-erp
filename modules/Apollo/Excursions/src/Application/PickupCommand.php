<?php

declare(strict_types=1);

namespace Apollo\Excursions\Application;

use Apollo\Excursions\Domain\ExcursionText;
use Apollo\Excursions\Domain\PickupInput;
use InvalidArgumentException;

final readonly class PickupCommand
{
    public function __construct(
        public string $excursionId,
        public string $id,
        public string $operationId,
        public int $expectedRevision,
        public PickupInput $input,
    ) {
        if (! ExcursionText::isId($excursionId) || ! ExcursionText::isId($id) || ! ExcursionText::isId($operationId)
            || $expectedRevision < 0 || $expectedRevision >= 2147483647
            || ($expectedRevision === 0 && $id !== $operationId)) {
            throw new InvalidArgumentException('Invalid excursion pickup command.');
        }
    }

    public function fingerprint(): string
    {
        return hash('sha256', json_encode([
            'pickup',
            $this->excursionId,
            $this->id,
            $this->expectedRevision,
            $this->input->fingerprintData(),
        ], JSON_THROW_ON_ERROR));
    }
}
