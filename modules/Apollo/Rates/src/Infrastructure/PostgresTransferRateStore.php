<?php

declare(strict_types=1);

namespace Apollo\Rates\Infrastructure;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Rates\Application\TransferRateCommand;
use Apollo\Rates\Application\TransferRateStore;
use Apollo\Rates\Contracts\TransferRateSearch;
use Apollo\Rates\Domain\RatePriority;
use Apollo\Rates\Domain\TransferTerms;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use stdClass;

final readonly class PostgresTransferRateStore implements TransferRateStore
{
    private const OPTION_FIELDS = ['id', 'revision', 'amount', 'child_amount', 'infant_amount', 'charge_unit', 'currency', 'vehicle', 'max_passengers'];

    private PostgresRateJournal $journal;

    public function __construct(private ConnectionInterface $database)
    {
        $this->journal = new PostgresRateJournal($database, 'apollo_rates_transfers', 'apollo_rates_transfer_changes', [
            'applies_both_directions' => false, 'child_amount' => null, 'infant_amount' => null,
        ]);
    }

    public function atomic(string $operator, string $operationId, callable $work): array
    {
        return $this->journal->atomic($operator, $operationId, $work);
    }

    public function previous(string $operator, string $operationId): ?array
    {
        return $this->journal->previous($operator, $operationId);
    }

    public function history(string $operator, string $id, int $page): array
    {
        return $this->journal->history($operator, $id, $page);
    }

    public function find(string $operator, string $id): ?array
    {
        $row = $this->rates($operator)->where('id', $id)->first();

        return $row === null ? null : $this->snapshot($row);
    }

    public function list(string $operator, array $filters, int $page, array $originOrder, array $zoneOrder): array
    {
        $query = $this->rates($operator);
        foreach (['origin_id', 'zone_id', 'mode', 'agency_id'] as $field) {
            if (isset($filters[$field])) {
                $query->where($field, $filters[$field]);
            }
        }
        if (isset($filters['active'])) {
            $query->where('active', $filters['active'] === 'true');
        }
        if (isset($filters['valid_on'])) {
            PostgresRateJournal::onDate($query, $filters['valid_on']);
        }
        $rows = $query->orderByRaw('array_position(CAST(? AS uuid[]), origin_id) NULLS LAST', [PostgresRateJournal::uuidArray($originOrder)])
            ->orderBy('origin_id')
            ->orderByRaw('array_position(CAST(? AS uuid[]), zone_id) NULLS LAST', [PostgresRateJournal::uuidArray($zoneOrder)])
            ->orderBy('zone_id')->orderBy('mode')->orderBy('normalized_vehicle')->orderBy('starts_on')->orderBy('id')
            ->offset(($page - 1) * self::PAGE_SIZE)->limit(self::PAGE_SIZE + 1)->get();

        return PostgresRateJournal::page($rows->map($this->snapshot(...))->all(), $page);
    }

    public function options(string $operator, TransferRateSearch $search, ?string $availableAgencyId): array
    {
        $query = $this->rates($operator)->where('origin_id', $search->originId)->where('zone_id', $search->zoneId)
            ->where('mode', $search->mode)->where('active', true)->where('max_passengers', '>=', $search->passengers)
            ->when($search->direction === TransferRateSearch::DIRECTION_DEPARTURE,
                static fn (Builder $q): Builder => $q->where('applies_both_directions', true));
        $rows = PostgresRateJournal::onDate(PostgresRateJournal::forAgency($query, $availableAgencyId), $search->date)
            ->orderBy('normalized_vehicle')->orderBy('currency')->orderBy('id')->get();

        return array_map(static fn (array $rate): array => array_intersect_key($rate, array_flip(self::OPTION_FIELDS)),
            RatePriority::forBuyer(array_values($rows->map($this->snapshot(...))->all())));
    }

    public function save(AuthorizedActor $actor, TransferRateCommand $command, ?array $before): array
    {
        $terms = $command->resolvedTerms($before);

        return $this->journal->save($actor, $command, $terms->fields(), $before,
            fn (): ?string => $this->overlap($actor->operatorId, $command->id, $terms));
    }

    private function overlap(string $operator, string $id, TransferTerms $terms): ?string
    {
        $query = $this->rates($operator)->where('id', '<>', $id)->where('origin_id', $terms->originId)
            ->where('zone_id', $terms->zoneId)->where('mode', $terms->mode)->where('currency', $terms->currency)
            ->where('agency_id', $terms->agencyId)->where('active', true)
            ->whereRaw('normalized_vehicle = apollo_rates_normalize(?)', [$terms->vehicle]);

        return PostgresRateJournal::overlapping($query, $terms->startsOn, $terms->endsOn)
            ->orderBy('starts_on')->orderBy('id')->value('id');
    }

    private function snapshot(stdClass $row): array
    {
        return [
            'id'                      => $row->id, 'origin_id' => $row->origin_id, 'zone_id' => $row->zone_id, 'mode' => $row->mode,
            'vehicle'                 => $row->vehicle, 'max_passengers' => (int) $row->max_passengers, 'charge_unit' => $row->charge_unit,
            'currency'                => $row->currency, 'amount' => (string) $row->amount, 'starts_on' => $row->starts_on, 'ends_on' => $row->ends_on,
            'agency_id'               => $row->agency_id, 'active' => (bool) $row->active,
            'applies_both_directions' => (bool) $row->applies_both_directions,
            'child_amount'            => $row->child_amount, 'infant_amount' => $row->infant_amount, 'revision' => (int) $row->revision,
        ];
    }

    private function rates(string $operator): Builder
    {
        return $this->database->table('apollo_rates_transfers')->where('operator_id', $operator);
    }
}
