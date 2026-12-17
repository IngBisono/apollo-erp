<?php

declare(strict_types=1);

namespace Apollo\Rates\Application;

use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Parties\Contracts\AgencyDirectory;
use Apollo\Rates\Contracts\TransferRateOptions;
use Apollo\Rates\Contracts\TransferRateSearch;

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

    public function activeHub(string $operator, string $originId, string $date): bool
    {
        $origin = $this->catalog->placeOn($operator, $originId, $date);

        return $origin !== null && $origin['active'] && in_array($origin['type'], ['airport', 'seaport'], true);
    }

    public function activeAgency(string $operator, string $agencyId): bool
    {
        return $this->agencies->agency($operator, $agencyId)['available'] ?? false;
    }
}
