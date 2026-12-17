<?php

declare(strict_types=1);

namespace Apollo\Catalog\Application;

use Apollo\Catalog\Domain\CatalogResource;
use Apollo\Catalog\Domain\ZoneAssignment;
use InvalidArgumentException;

final readonly class CatalogCommand
{
    public function __construct(
        public CatalogResource $resource,
        public string $id,
        public string $operationId,
        public int $expectedRevision,
        public array $details,
        public ?ZoneAssignment $assignment = null,
    ) {
        if ($resource === CatalogResource::Zone && $assignment !== null) {
            throw new InvalidArgumentException('A zone assignment belongs to a place.');
        }
    }

    public function fingerprint(): string
    {
        $details = $this->details;
        ksort($details);

        return hash('sha256', json_encode([$this->resource->value, $this->id, $this->expectedRevision,
            $details, $this->assignment?->snapshot()], JSON_THROW_ON_ERROR));
    }
}
