<?php

declare(strict_types=1);

namespace Apollo\Rates\Application;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Rates\Contracts\ExcursionRateSearch;
use Apollo\Rates\Domain\ExcursionTerms;

interface SupplierExcursionRateStore extends RateStore
{
    /** @param list<string> $excursionOrder */
    public function list(string $operator, array $filters, int $page, array $excursionOrder): array;

    /** @param SupplierRateCommand<ExcursionTerms> $command */
    public function save(AuthorizedActor $actor, SupplierRateCommand $command, ?array $before): array;

    /** @return list<array{id: string, revision: int, shift_id: ?string, charge_unit: string, currency: string, amount: string, child_amount: ?string, infant_amount: ?string, max_passengers: ?int, unit_name: ?string, unit_capacity: ?int}> */
    public function agreed(string $operator, string $supplierId, ExcursionRateSearch $search): array;
}
