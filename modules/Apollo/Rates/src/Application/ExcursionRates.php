<?php

declare(strict_types=1);

namespace Apollo\Rates\Application;

use Apollo\Excursions\Contracts\ExcursionDirectory;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Rates\Contracts\ExcursionRateSearch;
use InvalidArgumentException;

final readonly class ExcursionRates
{
    public function __construct(
        private RateLedger $ledger,
        private ExcursionRateStore $store,
        private ExcursionDirectory $excursions,
        private ResolveExcursionRates $resolver,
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

    public function options(ExcursionRateSearch $search): array
    {
        return $this->resolver->options($this->ledger->readableOperator(), $search);
    }

    public function apply(ExcursionRateCommand $command): array
    {
        return $this->ledger->apply($this->store, $command, function (AuthorizedActor $actor, ?array $before) use ($command): array {
            $this->validateReferences($actor->operatorId, $command, $before);

            return $this->store->save($actor, $command, $before);
        });
    }

    private function validateReferences(string $operator, ExcursionRateCommand $command, ?array $before): void
    {
        $terms = $command->terms;
        // A rate can still be withdrawn after its references have been deactivated.
        $validateAll = $terms->active || $before === null;
        if ((($validateAll || $before['excursion_id'] !== $terms->excursionId || $before['shift_id'] !== $terms->shiftId)
                && ! $this->resolver->activeExcursion($operator, $terms->excursionId, $terms->shiftId))
            || ($terms->agencyId !== null && ($validateAll || $before['agency_id'] !== $terms->agencyId)
                && ! $this->resolver->activeAgency($operator, $terms->agencyId))) {
            throw new InvalidArgumentException('Invalid excursion rate references.');
        }
    }
}
