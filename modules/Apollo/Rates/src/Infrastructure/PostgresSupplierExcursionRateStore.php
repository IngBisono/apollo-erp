<?php

declare(strict_types=1);

namespace Apollo\Rates\Infrastructure;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Rates\Application\SupplierExcursionRateStore;
use Apollo\Rates\Application\SupplierRateCommand;
use Apollo\Rates\Contracts\ExcursionRateSearch;
use Apollo\Rates\Domain\RatePriority;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use stdClass;

final readonly class PostgresSupplierExcursionRateStore implements SupplierExcursionRateStore
{
    use UsesRateJournal;

    public function __construct(private ConnectionInterface $database)
    {
        $this->journal = new PostgresRateJournal($database, 'apollo_rates_supplier_excursions', 'apollo_rates_supplier_excursion_changes');
    }

    public function list(string $operator, array $filters, int $page, array $excursionOrder): array
    {
        $query = PostgresRateJournal::filtered($this->rates($operator), $filters, [...ExcursionRateQuery::FILTERS, 'supplier_id']);

        return PostgresRateJournal::paged(ExcursionRateQuery::ordered($query, $excursionOrder), $page, $this->snapshot(...));
    }

    public function agreed(string $operator, string $supplierId, ExcursionRateSearch $search): array
    {
        $rows = ExcursionRateQuery::covering($this->rates($operator)->where('supplier_id', $supplierId), $search)->get();

        return array_map(ExcursionRateQuery::option(...), RatePriority::forShift(array_values($rows->map(
            fn (stdClass $row): array => [...$this->snapshot($row), 'normalized_unit_name' => $row->normalized_unit_name])->all())));
    }

    public function save(AuthorizedActor $actor, SupplierRateCommand $command, ?array $before): array
    {
        $terms = $command->terms;

        return $this->journal->save($actor, $command, $terms->fields(), $before,
            fn (): ?string => ExcursionRateQuery::overlapping($this->rates($actor->operatorId), $command->id, $terms->service)
                ->where('supplier_id', $terms->supplierId)->value('id'));
    }

    private function snapshot(stdClass $row): array
    {
        return [...ExcursionRateQuery::snapshot($row), 'supplier_id' => $row->supplier_id];
    }

    private function rates(string $operator): Builder
    {
        return $this->database->table('apollo_rates_supplier_excursions')->where('operator_id', $operator);
    }
}
