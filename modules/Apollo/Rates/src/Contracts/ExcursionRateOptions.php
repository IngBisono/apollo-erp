<?php

declare(strict_types=1);

namespace Apollo\Rates\Contracts;

interface ExcursionRateOptions
{
    /**
     * The caller supplies its authorized operator. An empty result means there is no authorized rate.
     * It prices the excursion only: ExcursionDirectory decides whether the date and passengers are available.
     * The quote uses the minimum number of units. ExcursionRateQuote recalculates it for more units.
     *
     * @return list<array{
     *     id: string,
     *     revision: int,
     *     shift_id: ?string,
     *     charge_unit: string,
     *     currency: string,
     *     amount: string,
     *     child_amount: ?string,
     *     infant_amount: ?string,
     *     max_passengers: ?int,
     *     unit_name: ?string,
     *     unit_capacity: ?int,
     *     quote: array{lines: list<array{concept: string, quantity: int, unit_amount: ?string, subtotal: ?string}>, total: ?string, total_status: string}
     * }>
     */
    public function options(string $operator, ExcursionRateSearch $search): array;
}
