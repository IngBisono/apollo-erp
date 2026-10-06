<?php

declare(strict_types=1);

namespace Apollo\Identity\Domain;

final readonly class ResourceScope
{
    public function __construct(
        public string $operatorId,
        public ?string $branchId = null,
        public ?int $assignedUserId = null,
    ) {}
}
