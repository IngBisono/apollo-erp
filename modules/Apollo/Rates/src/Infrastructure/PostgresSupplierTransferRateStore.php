<?php

declare(strict_types=1);

namespace Apollo\Rates\Infrastructure;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Rates\Application\SupplierRateCommand;
use Apollo\Rates\Application\SupplierTransferRateStore;
use Apollo\Rates\Contracts\TransferRateSearch;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use stdClass;

final readonly class PostgresSupplierTransferRateStore implements SupplierTransferRateStore
{
    use UsesRateJournal;

    public function __construct(private ConnectionInterface $database)
    {
        $this->journal = new PostgresRateJournal($database, 'apollo_rates_supplier_transfers', 'apollo_rates_supplier_transfer_changes');
    }

    public function list(string $operator, array $filters, int $page, array $originOrder, array $zoneOrder): array
    {
        $query = PostgresRateJournal::filtered($this->rates($operator), $filters, [...TransferRateQuery::FILTERS, 'supplier_id']);

        return PostgresRateJournal::paged(TransferRateQuery::ordered($query, $originOrder, $zoneOrder), $page, $this->snapshot(...));
    }

    public function agreed(string $operator, string $supplierId, TransferRateSearch $search): array
    {
        return array_values(TransferRateQuery::covering($this->rates($operator)->where('supplier_id', $supplierId), $search)->get()
            ->map(fn (stdClass $row): array => TransferRateQuery::option($this->snapshot($row)))->all());
    }

    public function save(AuthorizedActor $actor, SupplierRateCommand $command, ?array $before): array
    {
        $terms = $command->terms;

        return $this->journal->save($actor, $command, $terms->fields(), $before,
            fn (): ?string => TransferRateQuery::overlapping($this->rates($actor->operatorId), $command->id, $terms->service)
                ->where('supplier_id', $terms->supplierId)->value('id'));
    }

    private function snapshot(stdClass $row): array
    {
        return [...TransferRateQuery::snapshot($row), 'supplier_id' => $row->supplier_id];
    }

    private function rates(string $operator): Builder
    {
        return $this->database->table('apollo_rates_supplier_transfers')->where('operator_id', $operator);
    }
}
