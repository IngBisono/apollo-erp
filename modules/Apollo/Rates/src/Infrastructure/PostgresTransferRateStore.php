<?php

declare(strict_types=1);

namespace Apollo\Rates\Infrastructure;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Rates\Application\RateConflict;
use Apollo\Rates\Application\TransferRateCommand;
use Apollo\Rates\Application\TransferRates;
use Apollo\Rates\Application\TransferRateStore;
use Apollo\Rates\Contracts\TransferRateSearch;
use Apollo\Rates\Domain\TransferTerms;
use DateTimeImmutable;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\QueryException;
use stdClass;

final readonly class PostgresTransferRateStore implements TransferRateStore
{
    private const OPTION_FIELDS = ['id', 'revision', 'amount', 'charge_unit', 'currency', 'vehicle', 'max_passengers'];

    public function __construct(private ConnectionInterface $database) {}

    public function atomic(string $operator, string $operationId, callable $work): array
    {
        return $this->database->transaction(function () use ($operator, $operationId, $work): array {
            $this->database->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['apollo.rates.'.$operator.'.'.$operationId]);

            return $work();
        }, 3);
    }

    public function previous(string $operator, string $operationId): ?array
    {
        $row = $this->changes($operator)->where('operation_id', $operationId)->first();

        return $row === null ? null : [...$this->event($row), 'fingerprint' => $row->fingerprint,
            'actor_membership_id'                                           => $row->actor_membership_id];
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
            $this->onDate($query, $filters['valid_on']);
        }
        $rows = $query->orderByRaw('array_position(CAST(? AS uuid[]), origin_id) NULLS LAST', [$this->uuidArray($originOrder)])
            ->orderBy('origin_id')
            ->orderByRaw('array_position(CAST(? AS uuid[]), zone_id) NULLS LAST', [$this->uuidArray($zoneOrder)])
            ->orderBy('zone_id')->orderBy('mode')->orderBy('normalized_vehicle')->orderBy('starts_on')->orderBy('id')
            ->offset(($page - 1) * TransferRates::PAGE_SIZE)->limit(TransferRates::PAGE_SIZE + 1)->get();

        return $this->page($rows->map($this->snapshot(...))->all(), $page);
    }

    public function options(string $operator, TransferRateSearch $search, ?string $availableAgencyId): array
    {
        $query = $this->rates($operator)->where('origin_id', $search->originId)->where('zone_id', $search->zoneId)
            ->where('mode', $search->mode)->where('active', true)->where('max_passengers', '>=', $search->passengers)
            ->when($search->direction === TransferRateSearch::DIRECTION_DEPARTURE,
                static fn (Builder $q): Builder => $q->where('applies_both_directions', true))
            ->where(function (Builder $agency) use ($availableAgencyId): void {
                $agency->whereNull('agency_id');
                if ($availableAgencyId !== null) {
                    $agency->orWhere('agency_id', $availableAgencyId);
                }
            });
        $rows = $this->onDate($query, $search->date)
            ->orderBy('normalized_vehicle')->orderBy('currency')->orderBy('id')->get([...self::OPTION_FIELDS, 'agency_id']);
        $special = $rows->whereNotNull('agency_id');

        return ($special->isEmpty() ? $rows : $special)->values()->map(static fn (stdClass $row): array => [
            'id'             => $row->id, 'revision' => (int) $row->revision, 'amount' => (string) $row->amount,
            'charge_unit'    => $row->charge_unit, 'currency' => $row->currency, 'vehicle' => $row->vehicle,
            'max_passengers' => (int) $row->max_passengers,
        ])->all();
    }

    public function save(AuthorizedActor $actor, TransferRateCommand $command, ?array $before): array
    {
        $operator = $actor->operatorId;
        $values = [...$command->terms->fields(), 'revision' => $command->expectedRevision + 1];
        try {
            // Roll back the failed statement to a savepoint before looking up the winning rate.
            $this->database->transaction(function () use ($operator, $command, $values): void {
                if ($command->expectedRevision === 0) {
                    $this->rates($operator)->insert([...$values, 'operator_id' => $operator, 'id' => $command->id]);
                } elseif ($this->rates($operator)->where('id', $command->id)->where('revision', $command->expectedRevision)
                    ->update($values) !== 1) {
                    throw new RateConflict;
                }
            });
        } catch (QueryException $error) {
            if ($error->getCode() === '23505') {
                throw new RateConflict;
            }
            if ($error->getCode() !== '23P01') {
                throw $error;
            }

            throw new RateConflict($this->overlap($operator, $command->id, $command->terms));
        }
        $after = ['id' => $command->id, ...$values];
        $this->changes($operator)->insert([
            'operator_id'   => $operator, 'operation_id' => $command->operationId, 'entity_id' => $command->id,
            'actor_user_id' => $actor->userId, 'actor_membership_id' => $actor->membershipId,
            'fingerprint'   => $command->fingerprint(), 'occurred_at' => gmdate('c'),
            'before'        => $before === null ? null : json_encode($before, JSON_THROW_ON_ERROR),
            'after'         => json_encode($after, JSON_THROW_ON_ERROR),
        ]);

        return $after;
    }

    public function history(string $operator, string $id, int $page): array
    {
        $rows = $this->changes($operator)->where('entity_id', $id)->orderByDesc('revision')
            ->offset(($page - 1) * TransferRates::PAGE_SIZE)->limit(TransferRates::PAGE_SIZE + 1)->get();

        return $this->page($rows->map($this->event(...))->all(), $page);
    }

    private function overlap(string $operator, string $id, TransferTerms $terms): ?string
    {
        return $this->rates($operator)->where('id', '<>', $id)->where('origin_id', $terms->originId)
            ->where('zone_id', $terms->zoneId)->where('mode', $terms->mode)->where('currency', $terms->currency)
            ->where('agency_id', $terms->agencyId)->where('active', true)
            ->whereRaw('normalized_vehicle = apollo_rates_normalize(?)', [$terms->vehicle])
            ->whereRaw("daterange(starts_on, ends_on, '[)') && daterange(CAST(? AS date), CAST(? AS date), '[)')", [$terms->startsOn, $terms->endsOn])
            ->orderBy('starts_on')->orderBy('id')->value('id');
    }

    private function event(stdClass $row): array
    {
        return [
            'operation_id' => $row->operation_id, 'entity_id' => $row->entity_id, 'actor_user_id' => (int) $row->actor_user_id,
            'before'       => $row->before === null ? null : $this->normalizeRate(json_decode($row->before, true, flags: JSON_THROW_ON_ERROR)),
            'after'        => $this->normalizeRate(json_decode($row->after, true, flags: JSON_THROW_ON_ERROR)),
            'occurred_at'  => (new DateTimeImmutable($row->occurred_at))->format('c'),
        ];
    }

    private function normalizeRate(array $rate): array
    {
        return array_key_exists('applies_both_directions', $rate) ? $rate : [...$rate, 'applies_both_directions' => false];
    }

    private function snapshot(stdClass $row): array
    {
        return [
            'id'                      => $row->id, 'origin_id' => $row->origin_id, 'zone_id' => $row->zone_id, 'mode' => $row->mode,
            'vehicle'                 => $row->vehicle, 'max_passengers' => (int) $row->max_passengers, 'charge_unit' => $row->charge_unit,
            'currency'                => $row->currency, 'amount' => (string) $row->amount, 'starts_on' => $row->starts_on, 'ends_on' => $row->ends_on,
            'agency_id'               => $row->agency_id, 'active' => (bool) $row->active,
            'applies_both_directions' => (bool) $row->applies_both_directions, 'revision' => (int) $row->revision,
        ];
    }

    private function page(array $rows, int $page): array
    {
        return ['data' => array_slice($rows, 0, TransferRates::PAGE_SIZE), 'page' => $page,
            'has_more' => $page < TransferRates::MAX_PAGE && count($rows) > TransferRates::PAGE_SIZE];
    }

    private function rates(string $operator): Builder
    {
        return $this->database->table('apollo_rates_transfers')->where('operator_id', $operator);
    }

    private function changes(string $operator): Builder
    {
        return $this->database->table('apollo_rates_transfer_changes')->where('operator_id', $operator);
    }

    private function onDate(Builder $query, string $date): Builder
    {
        return $query->whereRaw("daterange(starts_on, ends_on, '[)') @> CAST(? AS date)", [$date]);
    }

    /** @param list<string> $ids */
    private function uuidArray(array $ids): string
    {
        return '{'.implode(',', $ids).'}';
    }
}
