<?php

declare(strict_types=1);

namespace Apollo\Rates\Application;

use Apollo\Excursions\Contracts\ExcursionDirectory;
use Apollo\Parties\Contracts\AgencyDirectory;
use Apollo\Rates\Contracts\ExcursionRateOptions;
use Apollo\Rates\Contracts\ExcursionRateQuote;
use Apollo\Rates\Contracts\ExcursionRateSearch;
use Apollo\Rates\Domain\ExcursionTerms;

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
            'quote' => ExcursionRateQuote::forSearch($rate, $search),
        ], $this->store->options($operator, $search, $agency));
    }

    /** The stored excursion of a rate only needs to be active while the rate is, so it can still be withdrawn. */
    public function acceptsService(string $operator, ExcursionTerms $terms, ?array $before): bool
    {
        $keeps = ! $terms->active && $before !== null
            && $before['excursion_id'] === $terms->excursionId && $before['shift_id'] === $terms->shiftId;

        return $keeps || $this->activeExcursion($operator, $terms->excursionId, $terms->shiftId);
    }

    /** A null shift stands for every shift of the excursion. */
    private function activeExcursion(string $operator, string $excursionId, ?string $shiftId): bool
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
