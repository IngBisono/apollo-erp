<?php

declare(strict_types=1);

namespace Apollo\Parties\Domain;

final readonly class Partner
{
    public function __construct(
        public int $id,
        public string $type,
        public ?int $parentId,
        public bool $archived,
        public array $fields,
        public string $version,
    ) {}

    public function fits(PartyKind $kind, ?int $parentId): bool
    {
        return $kind === PartyKind::Contact
            ? $this->type === 'individual' && $this->parentId === $parentId
            : $this->type === 'company';
    }
}
