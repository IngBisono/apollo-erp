<?php

declare(strict_types=1);

namespace Apollo\Rates\Infrastructure;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Rates\Application\ExcursionRateCommand;
use Apollo\Rates\Application\ExcursionRateStore;
use Apollo\Rates\Contracts\ExcursionRateSearch;
use Apollo\Rates\Domain\RatePriority;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use stdClass;

final readonly class PostgresExcursionRateStore implements ExcursionRateStore
{
    use UsesRateJournal;

    public function __construct(private ConnectionInterface $database)
    {
        $this->journal = new PostgresRateJournal($database, 'apollo_rates_excursions', 'apollo_rates_excursion_changes');
    }

    public function list(string $operator, array $filters, int $page, array $excursionOrder): array
    {
        $query = PostgresRateJournal::filtered($this->rates($operator), $filters, [...ExcursionRateQuery::FILTERS, 'agency_id']);

        return PostgresRateJournal::paged(ExcursionRateQuery::ordered($query, $excursionOrder), $page, $this->snapshot(...));
    }

    public function options(string $operator, ExcursionRateSearch $search, ?string $availableAgencyId): array
    {
        $rows = ExcursionRateQuery::covering(PostgresRateJournal::forAgency($this->rates($operator), $availableAgencyId), $search)->get();

        return array_map(ExcursionRateQuery::option(...), RatePriority::forShift(RatePriority::forBuyer(array_values($rows->map(
            fn (stdClass $row): array => [...$this->snapshot($row), 'normalized_unit_name' => $row->normalized_unit_name])->all()))));
    }

    public function save(AuthorizedActor $actor, ExcursionRateCommand $command, ?array $before): array
    {
        $terms = $command->terms;

        return $this->journal->save($actor, $command, $terms->fields(), $before,
            fn (): ?string => ExcursionRateQuery::overlapping($this->rates($actor->operatorId), $command->id, $terms)
                ->where('agency_id', $terms->agencyId)->where('currency', $terms->currency)->value('id'));
    }

    private function snapshot(stdClass $row): array
    {
        return [...ExcursionRateQuery::snapshot($row), 'agency_id' => $row->agency_id];
    }

    private function rates(string $operator): Builder
    {
        return $this->database->table('apollo_rates_excursions')->where('operator_id', $operator);
    }
}
