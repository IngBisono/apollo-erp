<?php

declare(strict_types=1);

namespace Apollo\Rates\Application;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Rates\Contracts\TransferRateSearch;
use Apollo\Rates\Domain\TransferTerms;

interface SupplierTransferRateStore extends RateStore
{
    /** @param list<string> $originOrder @param list<string> $zoneOrder */
    public function list(string $operator, array $filters, int $page, array $originOrder, array $zoneOrder): array;

    /** @param SupplierRateCommand<TransferTerms> $command */
    public function save(AuthorizedActor $actor, SupplierRateCommand $command, ?array $before): array;

    /** @return list<array{id: string, revision: int, amount: string, child_amount: ?string, infant_amount: ?string, charge_unit: string, currency: string, vehicle: string, max_passengers: int}> */
    public function agreed(string $operator, string $supplierId, TransferRateSearch $search): array;
}
