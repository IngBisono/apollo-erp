<?php

declare(strict_types=1);

namespace Apollo\Rates\Application;

use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Parties\Contracts\AgencyDirectory;
use Apollo\Rates\Contracts\TransferRateOptions;
use Apollo\Rates\Contracts\TransferRateSearch;
use Apollo\Rates\Domain\TransferTerms;

final readonly class ResolveTransferRates implements TransferRateOptions
{
    public function __construct(
        private TransferRateStore $store,
        private CatalogDirectory $catalog,
        private AgencyDirectory $agencies,
    ) {}

    public function options(string $operator, TransferRateSearch $search): array
    {
        if (! $this->activeHub($operator, $search->originId, $search->date) ||
            ! $this->catalog->zoneActive($operator, $search->zoneId)) {
            return [];
        }

        $agency = $search->agencyId !== null && $this->activeAgency($operator, $search->agencyId) ? $search->agencyId : null;

        return $this->store->options($operator, $search, $agency);
    }

    /** The stored places of a rate only need to be active while the rate is, so it can still be withdrawn. */
    public function acceptsService(string $operator, TransferTerms $terms, ?array $before): bool
    {
        $validateAll = $terms->active || $before === null;

        return ((! $validateAll && $before['origin_id'] === $terms->originId) || $this->activeHub($operator, $terms->originId, $terms->startsOn))
            && ((! $validateAll && $before['zone_id'] === $terms->zoneId) || $this->catalog->zoneActive($operator, $terms->zoneId));
    }

    private function activeHub(string $operator, string $originId, string $date): bool
    {
        $origin = $this->catalog->placeOn($operator, $originId, $date);

        return $origin !== null && $origin['active'] && in_array($origin['type'], ['airport', 'seaport'], true);
    }

    public function activeAgency(string $operator, string $agencyId): bool
    {
        return $this->agencies->agency($operator, $agencyId)['available'] ?? false;
    }
}
