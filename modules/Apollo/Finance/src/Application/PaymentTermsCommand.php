<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\FinanceText;
use Apollo\Finance\Domain\PaymentTermsDraft;
use InvalidArgumentException;

final readonly class PaymentTermsCommand
{
    public function __construct(
        public string $operationId,
        public int $expectedRevision,
        public PaymentTermsDraft $draft,
    ) {
        if (! FinanceText::isId($operationId) || $expectedRevision < 0 || $expectedRevision > FinanceOperation::MAX_REVISION) {
            throw new InvalidArgumentException('Invalid payment terms command.');
        }
    }

    public function fingerprint(): string
    {
        return hash('sha256', json_encode([
            $this->expectedRevision,
            $this->draft->defaultDays,
            $this->draft->agencies,
        ], JSON_THROW_ON_ERROR));
    }
}
