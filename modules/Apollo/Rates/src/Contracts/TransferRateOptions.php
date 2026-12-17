<?php

declare(strict_types=1);

namespace Apollo\Rates\Contracts;

interface TransferRateOptions
{
    /**
     * The caller supplies its authorized operator. An empty result means there is no authorized rate.
     *
     * @return list<array{id: string, revision: int, amount: string, charge_unit: string, currency: string, vehicle: string, max_passengers: int}>
     */
    public function options(string $operator, TransferRateSearch $search): array;
}
