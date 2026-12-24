<?php

declare(strict_types=1);

namespace Apollo\Rates\Infrastructure;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Rates\Application\ExcursionRateCommand;
use Apollo\Rates\Application\ExcursionRateStore;
use Apollo\Rates\Contracts\ExcursionRateSearch;
use Apollo\Rates\Domain\ExcursionTerms;
use Apollo\Rates\Domain\RatePriority;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use stdClass;

final readonly class PostgresExcursionRateStore implements ExcursionRateStore
{
    private const OPTION_FIELDS = ['id', 'revision', 'shift_id', 'charge_unit', 'currency', 'amount', 'child_amount',
        'infant_amount', 'max_passengers', 'unit_name', 'unit_capacity'];

    private PostgresRateJournal $journal;

    public function __construct(private ConnectionInterface $database)
    {
        $this->journal = new PostgresRateJournal($database, 'apollo_rates_excursions', 'apollo_rates_excursion_changes');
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

    public function list(string $operator, array $filters, int $page, array $excursionOrder): array
    {
        $query = $this->rates($operator);
        foreach (['excursion_id', 'shift_id', 'agency_id', 'charge_unit', 'currency'] as $field) {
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
        $rows = $query->orderByRaw('array_position(CAST(? AS uuid[]), excursion_id) NULLS LAST', [PostgresRateJournal::uuidArray($excursionOrder)])
            ->orderBy('excursion_id')->orderByRaw('shift_id NULLS FIRST')->orderBy('charge_unit')
            ->orderByRaw('normalized_unit_name NULLS FIRST')->orderBy('currency')->orderBy('starts_on')->orderBy('id')
            ->offset(($page - 1) * self::PAGE_SIZE)->limit(self::PAGE_SIZE + 1)->get();

        return PostgresRateJournal::page($rows->map($this->snapshot(...))->all(), $page);
    }

    public function options(string $operator, ExcursionRateSearch $search, ?string $availableAgencyId): array
    {
        $query = $this->rates($operator)->where('excursion_id', $search->excursionId)->where('active', true)
            ->where(static fn (Builder $shift): Builder => $shift->whereNull('shift_id')->orWhere('shift_id', $search->shiftId))
            // Only group rates have a limit. Unit rates cover any passenger count with more units.
            ->where(static fn (Builder $limit): Builder => $limit->whereNull('max_passengers')->orWhere('max_passengers', '>=', $search->passengers()));
        $rows = PostgresRateJournal::onDate(PostgresRateJournal::forAgency($query, $availableAgencyId), $search->date)
            ->orderBy('charge_unit')->orderByRaw('normalized_unit_name NULLS FIRST')->orderBy('currency')->orderBy('id')->get();

        return array_map(static fn (array $rate): array => array_intersect_key($rate, array_flip(self::OPTION_FIELDS)),
            RatePriority::forShift(RatePriority::forBuyer(array_values($rows->map(
                fn (stdClass $row): array => [...$this->snapshot($row), 'normalized_unit_name' => $row->normalized_unit_name])->all()))));
    }

    public function save(AuthorizedActor $actor, ExcursionRateCommand $command, ?array $before): array
    {
        return $this->journal->save($actor, $command, $command->terms->fields(), $before,
            fn (): ?string => $this->overlap($actor->operatorId, $command->id, $command->terms));
    }

    private function overlap(string $operator, string $id, ExcursionTerms $terms): ?string
    {
        $query = $this->rates($operator)->where('id', '<>', $id)->where('excursion_id', $terms->excursionId)
            ->where('shift_id', $terms->shiftId)->where('agency_id', $terms->agencyId)->where('currency', $terms->currency)
            ->where('charge_unit', $terms->chargeUnit)->where('active', true)
            ->whereRaw('normalized_unit_name IS NOT DISTINCT FROM apollo_rates_normalize(?)', [$terms->unitName]);

        return PostgresRateJournal::overlapping($query, $terms->startsOn, $terms->endsOn)
            ->orderBy('starts_on')->orderBy('id')->value('id');
    }

    private function snapshot(stdClass $row): array
    {
        return [
            'id'             => $row->id, 'excursion_id' => $row->excursion_id, 'shift_id' => $row->shift_id, 'agency_id' => $row->agency_id,
            'charge_unit'    => $row->charge_unit, 'currency' => $row->currency, 'amount' => (string) $row->amount,
            'child_amount'   => $row->child_amount, 'infant_amount' => $row->infant_amount,
            'max_passengers' => $row->max_passengers === null ? null : (int) $row->max_passengers,
            'unit_name'      => $row->unit_name, 'unit_capacity' => $row->unit_capacity === null ? null : (int) $row->unit_capacity,
            'starts_on'      => $row->starts_on, 'ends_on' => $row->ends_on, 'active' => (bool) $row->active, 'revision' => (int) $row->revision,
        ];
    }

    private function rates(string $operator): Builder
    {
        return $this->database->table('apollo_rates_excursions')->where('operator_id', $operator);
    }
}
