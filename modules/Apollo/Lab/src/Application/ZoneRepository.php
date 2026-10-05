<?php

declare(strict_types=1);

namespace Apollo\Lab\Application;

use Apollo\Lab\Domain\Zone;
use Apollo\Lab\Domain\ZoneInput;

interface ZoneRepository
{
    /** @return array{data: list<Zone>, page: int, total: int} */
    public function page(int $page): array;

    // Implementations commit the zone and its event together or neither.
    public function create(ZoneInput $input): Zone;

    public function update(string $id, int $version, ZoneInput $input): Zone;
}
