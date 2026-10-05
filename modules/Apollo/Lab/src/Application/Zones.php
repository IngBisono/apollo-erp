<?php

declare(strict_types=1);

namespace Apollo\Lab\Application;

use Apollo\Lab\Domain\Zone;
use Apollo\Lab\Domain\ZoneInput;

final readonly class Zones
{
    public function __construct(private ZoneRepository $repository) {}

    public function list(int $page): array
    {
        if ($page < 1 || $page > 100) {
            throw new \InvalidArgumentException('Página inválida.');
        }

        return $this->repository->page($page);
    }

    public function create(string $code, string $name): Zone
    {
        return $this->repository->create(new ZoneInput($code, $name));
    }

    public function update(string $id, int $version, string $code, string $name): Zone
    {
        if (! preg_match('/^[a-zA-Z0-9-]{1,64}$/D', $id) || $version < 1 || $version >= 9007199254740991) {
            throw new \InvalidArgumentException('Identificador o versión inválidos.');
        }

        return $this->repository->update($id, $version, new ZoneInput($code, $name));
    }
}
