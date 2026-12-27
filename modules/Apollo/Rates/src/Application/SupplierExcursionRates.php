<?php

declare(strict_types=1);

namespace Apollo\Rates\Application;

use Apollo\Excursions\Contracts\ExcursionDirectory;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Rates\Domain\ExcursionTerms;
use InvalidArgumentException;

final readonly class SupplierExcursionRates
{
    public function __construct(
        private RateLedger $ledger,
        private SupplierExcursionRateStore $store,
        private ExcursionDirectory $excursions,
        private ResolveExcursionRates $services,
        private SupplierReferences $suppliers,
    ) {}

    public function list(array $filters, int $page): array
    {
        $operator = $this->ledger->readableOperator();

        return $this->store->list($operator, $filters, $page, $this->excursions->orderedIds($operator));
    }

    public function find(string $id): array
    {
        return $this->ledger->find($this->store, $id);
    }

    public function history(string $id, int $page): array
    {
        return $this->ledger->history($this->store, $id, $page);
    }

    /** @param SupplierRateCommand<ExcursionTerms> $command */
    public function apply(SupplierRateCommand $command): array
    {
        return $this->ledger->apply($this->store, $command, function (AuthorizedActor $actor, ?array $before) use ($command): array {
            if (! $this->services->acceptsService($actor->operatorId, $command->terms->service, $before)
                || ! $this->suppliers->accepts($actor->operatorId, $command->terms, $before)) {
                throw new InvalidArgumentException('Invalid supplier excursion rate references.');
            }

            return $this->store->save($actor, $command, $before);
        });
    }
}
