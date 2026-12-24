<?php

declare(strict_types=1);

namespace Apollo\Rates\Application;

use Apollo\Rates\Domain\ExcursionTerms;

final readonly class ExcursionRateCommand extends RateCommand
{
    public function __construct(string $id, string $operationId, int $expectedRevision, public ExcursionTerms $terms)
    {
        parent::__construct($id, $operationId, $expectedRevision);
    }

    protected function intent(): array
    {
        return $this->terms->fields();
    }
}
