<?php

declare(strict_types=1);

namespace Apollo\Rates\Application;

use Apollo\Excursions\Contracts\ExcursionDirectory;
use Apollo\Parties\Contracts\AgencyDirectory;
use Apollo\Rates\Contracts\ExcursionRateOptions;
use Apollo\Rates\Contracts\ExcursionRateQuote;
use Apollo\Rates\Contracts\ExcursionRateSearch;

final readonly class ResolveExcursionRates implements ExcursionRateOptions
{
    public function __construct(
        private ExcursionRateStore $store,
        private ExcursionDirectory $excursions,
        private AgencyDirectory $agencies,
    ) {}

    public function options(string $operator, ExcursionRateSearch $search): array
    {
        if (! $this->activeExcursion($operator, $search->excursionId, $search->shiftId)) {
            return [];
        }
        $agency = $search->agencyId !== null && $this->activeAgency($operator, $search->agencyId) ? $search->agencyId : null;

        return array_map(static fn (array $rate): array => [
            ...$rate,
            'quote' => self::quote($rate, $search),
        ], $this->store->options($operator, $search, $agency));
    }

    /**
     * @param  array{charge_unit: string, amount: string, child_amount: ?string, infant_amount: ?string, max_passengers: ?int, unit_capacity: ?int, ...}  $rate
     * @return array{lines: list<array{concept: string, quantity: int, unit_amount: ?string, subtotal: ?string}>, total: ?string, total_status: string}
     */
    private static function quote(array $rate, ExcursionRateSearch $search): array
    {
        $quote = ExcursionRateQuote::calculate($rate, $search->adults, $search->children, $search->infants);
        if ($rate['charge_unit'] !== 'unit' || $search->units === null || $search->units <= $quote['lines'][0]['quantity']) {
            return $quote;
        }

        return ExcursionRateQuote::calculate($rate, $search->adults, $search->children, $search->infants, $search->units);
    }

    /** A null shift stands for every shift of the excursion. */
    public function activeExcursion(string $operator, string $excursionId, ?string $shiftId): bool
    {
        $excursion = $this->excursions->excursion($operator, $excursionId);
        if ($excursion === null || ! $excursion['active']) {
            return false;
        }

        return $shiftId === null || (array_column($excursion['shifts'], 'active', 'id')[$shiftId] ?? false);
    }

    public function activeAgency(string $operator, string $agencyId): bool
    {
        return $this->agencies->agency($operator, $agencyId)['available'] ?? false;
    }
}
