<?php

declare(strict_types=1);

namespace Apollo\Rates\Application;

use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Rates\Contracts\TransferRateSearch;
use InvalidArgumentException;

final readonly class TransferRates
{
    public function __construct(
        private RateLedger $ledger,
        private TransferRateStore $store,
        private CatalogDirectory $catalog,
        private ResolveTransferRates $resolver,
    ) {}

    public function list(array $filters, int $page): array
    {
        $operator = $this->ledger->readableOperator();

        return $this->store->list($operator, $filters, $page,
            $this->catalog->orderedHubIds($operator), $this->catalog->orderedZoneIds($operator));
    }

    public function find(string $id): array
    {
        return $this->ledger->find($this->store, $id);
    }

    public function history(string $id, int $page): array
    {
        return $this->ledger->history($this->store, $id, $page);
    }

    public function options(TransferRateSearch $search): array
    {
        return $this->resolver->options($this->ledger->readableOperator(), $search);
    }

    public function apply(TransferRateCommand $command): array
    {
        return $this->ledger->apply($this->store, $command, function (AuthorizedActor $actor, ?array $before) use ($command): array {
            $this->validateReferences($actor->operatorId, $command, $before);

            return $this->store->save($actor, $command, $before);
        });
    }

    private function validateReferences(string $operator, TransferRateCommand $command, ?array $before): void
    {
        $terms = $command->terms;
        // A rate can still be withdrawn after its references have been deactivated.
        $validateAll = $terms->active || $before === null;
        if ((($validateAll || $before['origin_id'] !== $terms->originId)
                && ! $this->resolver->activeHub($operator, $terms->originId, $terms->startsOn))
            || (($validateAll || $before['zone_id'] !== $terms->zoneId) && ! $this->catalog->zoneActive($operator, $terms->zoneId))
            || ($terms->agencyId !== null && ($validateAll || $before['agency_id'] !== $terms->agencyId)
                && ! $this->resolver->activeAgency($operator, $terms->agencyId))) {
            throw new InvalidArgumentException('Invalid transfer rate references.');
        }
    }
}
