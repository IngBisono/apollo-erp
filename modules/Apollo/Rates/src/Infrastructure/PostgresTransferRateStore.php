<?php

declare(strict_types=1);

namespace Apollo\Rates\Infrastructure;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Rates\Application\TransferRateCommand;
use Apollo\Rates\Application\TransferRateStore;
use Apollo\Rates\Contracts\TransferRateSearch;
use Apollo\Rates\Domain\RatePriority;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use stdClass;

final readonly class PostgresTransferRateStore implements TransferRateStore
{
    use UsesRateJournal;

    public function __construct(private ConnectionInterface $database)
    {
        $this->journal = new PostgresRateJournal($database, 'apollo_rates_transfers', 'apollo_rates_transfer_changes', [
            'applies_both_directions' => false, 'child_amount' => null, 'infant_amount' => null,
        ]);
    }

    public function list(string $operator, array $filters, int $page, array $originOrder, array $zoneOrder): array
    {
        $query = PostgresRateJournal::filtered($this->rates($operator), $filters, [...TransferRateQuery::FILTERS, 'agency_id']);

        return PostgresRateJournal::paged(TransferRateQuery::ordered($query, $originOrder, $zoneOrder), $page, $this->snapshot(...));
    }

    public function options(string $operator, TransferRateSearch $search, ?string $availableAgencyId): array
    {
        $rows = TransferRateQuery::covering(PostgresRateJournal::forAgency($this->rates($operator), $availableAgencyId), $search)->get();

        return array_map(TransferRateQuery::option(...), RatePriority::forBuyer(array_values($rows->map($this->snapshot(...))->all())));
    }

    public function save(AuthorizedActor $actor, TransferRateCommand $command, ?array $before): array
    {
        $terms = $command->resolvedTerms($before);

        return $this->journal->save($actor, $command, $terms->fields(), $before,
            fn (): ?string => TransferRateQuery::overlapping($this->rates($actor->operatorId), $command->id, $terms)
                ->where('agency_id', $terms->agencyId)->where('currency', $terms->currency)->value('id'));
    }

    private function snapshot(stdClass $row): array
    {
        return [...TransferRateQuery::snapshot($row), 'agency_id' => $row->agency_id];
    }

    private function rates(string $operator): Builder
    {
        return $this->database->table('apollo_rates_transfers')->where('operator_id', $operator);
    }
}
