<?php

declare(strict_types=1);

namespace Apollo\Lab\Domain;

final readonly class Zone
{
    public function __construct(
        public string $id,
        public string $code,
        public string $name,
        public int $version,
    ) {}

    public function toArray(): array
    {
        return ['id' => $this->id, 'code' => $this->code, 'name' => $this->name, 'version' => $this->version];
    }
}
