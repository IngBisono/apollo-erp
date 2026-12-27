<?php

declare(strict_types=1);

namespace Apollo\Rates\Infrastructure;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Rates\Application\RateCommand;
use Apollo\Rates\Application\RateConflict;
use Apollo\Rates\Application\RateStore;
use Closure;
use DateTimeImmutable;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\QueryException;
use stdClass;

/** Append-only change log and guarded writes shared by the rate tables. */
final readonly class PostgresRateJournal
{
    /** @param array<string, mixed> $defaults Values for fields missing from snapshots recorded before they existed. */
    public function __construct(
        private ConnectionInterface $database,
        private string $rateTable,
        private string $changeTable,
        private array $defaults = [],
    ) {}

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

    public function history(string $operator, string $id, int $page): array
    {
        return self::paged($this->changes($operator)->where('entity_id', $id)->orderByDesc('revision'), $page, $this->event(...));
    }

    /**
     * @param  array<string, mixed>  $fields
     * @param  Closure(): ?string  $overlap  Finds the active rate that prevented the write.
     */
    public function save(AuthorizedActor $actor, RateCommand $command, array $fields, ?array $before, Closure $overlap): array
    {
        $operator = $actor->operatorId;
        $values = [...$fields, 'revision' => $command->expectedRevision + 1];
        try {
            // Roll back the failed statement to a savepoint before looking up the winning rate.
            $this->database->transaction(function () use ($operator, $command, $values): void {
                $rates = $this->database->table($this->rateTable);
                if ($command->expectedRevision === 0) {
                    $rates->insert([...$values, 'operator_id' => $operator, 'id' => $command->id]);
                } elseif ($rates->where('operator_id', $operator)->where('id', $command->id)
                    ->where('revision', $command->expectedRevision)->update($values) !== 1) {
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

            throw new RateConflict($overlap());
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

    /** @param list<string> $fields Columns that filter by their exact value. */
    public static function filtered(Builder $query, array $filters, array $fields): Builder
    {
        foreach ($fields as $field) {
            if (isset($filters[$field])) {
                $query->where($field, $filters[$field]);
            }
        }
        if (isset($filters['active'])) {
            $query->where('active', $filters['active'] === 'true');
        }

        return isset($filters['valid_on']) ? self::onDate($query, $filters['valid_on']) : $query;
    }

    /** @param Closure(stdClass): array<string, mixed> $row */
    public static function paged(Builder $query, int $page, Closure $row): array
    {
        return self::page($query->offset(($page - 1) * RateStore::PAGE_SIZE)->limit(RateStore::PAGE_SIZE + 1)->get()->map($row)->all(), $page);
    }

    private static function page(array $rows, int $page): array
    {
        return ['data' => array_slice($rows, 0, RateStore::PAGE_SIZE), 'page' => $page,
            'has_more' => $page < RateStore::MAX_PAGE && count($rows) > RateStore::PAGE_SIZE];
    }

    public static function onDate(Builder $query, string $date): Builder
    {
        return $query->whereRaw("daterange(starts_on, ends_on, '[)') @> CAST(? AS date)", [$date]);
    }

    /** General rates plus those of the available agency. */
    public static function forAgency(Builder $query, ?string $availableAgencyId): Builder
    {
        return $query->where(function (Builder $agency) use ($availableAgencyId): void {
            $agency->whereNull('agency_id');
            if ($availableAgencyId !== null) {
                $agency->orWhere('agency_id', $availableAgencyId);
            }
        });
    }

    public static function overlapping(Builder $query, string $startsOn, ?string $endsOn): Builder
    {
        return $query->whereRaw("daterange(starts_on, ends_on, '[)') && daterange(CAST(? AS date), CAST(? AS date), '[)')", [$startsOn, $endsOn]);
    }

    /** @param list<string> $ids */
    public static function uuidArray(array $ids): string
    {
        return '{'.implode(',', $ids).'}';
    }

    private function event(stdClass $row): array
    {
        return [
            'operation_id' => $row->operation_id, 'entity_id' => $row->entity_id, 'actor_user_id' => (int) $row->actor_user_id,
            'before'       => $row->before === null ? null : $this->recorded($row->before),
            'after'        => $this->recorded($row->after),
            'occurred_at'  => (new DateTimeImmutable($row->occurred_at))->format('c'),
        ];
    }

    private function recorded(string $snapshot): array
    {
        return [...$this->defaults, ...json_decode($snapshot, true, flags: JSON_THROW_ON_ERROR)];
    }

    private function changes(string $operator): Builder
    {
        return $this->database->table($this->changeTable)->where('operator_id', $operator);
    }
}
