<?php

declare(strict_types=1);

namespace Apollo\Excursions\Application;

use Apollo\Excursions\Domain\ExcursionInput;
use Apollo\Excursions\Domain\ExcursionText;
use InvalidArgumentException;

final readonly class ExcursionCommand
{
    public function __construct(
        public string $id,
        public string $operationId,
        public int $expectedRevision,
        public ExcursionInput $input,
    ) {
        if (! ExcursionText::isId($id) || ! ExcursionText::isId($operationId)
            || $expectedRevision < 0 || $expectedRevision >= 2147483647
            || ($expectedRevision === 0 && $id !== $operationId)) {
            throw new InvalidArgumentException('Invalid excursion command.');
        }
    }

    public function fingerprint(): string
    {
        return hash('sha256', json_encode([
            'excursion',
            $this->id,
            $this->expectedRevision,
            $this->input->fingerprintData(),
        ], JSON_THROW_ON_ERROR));
    }
}
