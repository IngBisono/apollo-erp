<?php

declare(strict_types=1);

namespace Apollo\Rates\Application;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Rates\Contracts\ExcursionRateSearch;

interface ExcursionRateStore extends RateStore
{
    /** @param list<string> $excursionOrder */
    public function list(string $operator, array $filters, int $page, array $excursionOrder): array;

    public function save(AuthorizedActor $actor, ExcursionRateCommand $command, ?array $before): array;

    /** @return list<array{id: string, revision: int, shift_id: ?string, charge_unit: string, currency: string, amount: string, child_amount: ?string, infant_amount: ?string, max_passengers: ?int, unit_name: ?string, unit_capacity: ?int}> */
    public function options(string $operator, ExcursionRateSearch $search, ?string $availableAgencyId): array;
}
