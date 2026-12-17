<?php

declare(strict_types=1);

namespace Apollo\Catalog\Infrastructure;

use Apollo\Catalog\Application\Catalog;
use Apollo\Catalog\Application\CatalogCommand;
use Apollo\Catalog\Application\CatalogStore;
use Apollo\Catalog\Domain\CatalogConflict;
use Apollo\Catalog\Domain\CatalogResource;
use Apollo\Catalog\Domain\ZoneAssignment;
use Apollo\Identity\Contracts\AuthorizedActor;
use DateTimeImmutable;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\PostgresConnection;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\QueryException;
use RuntimeException;
use stdClass;

final readonly class PostgresCatalogStore implements CatalogStore
{
    public function __construct(private ConnectionInterface $database) {}

    public function atomic(string $operatorId, callable $operation): array
    {
        if (! $this->database instanceof PostgresConnection) {
            throw new RuntimeException('Catalog requires PostgreSQL.');
        }

        return $this->database->transaction(function () use ($operatorId, $operation): array {
            // Serialize duplicate checks, replay and interval transitions even when rows do not exist yet.
            $this->database->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['apollo.catalog.'.$operatorId]);

            return $operation();
        });
    }

    private function entries(CatalogResource $resource, string $operatorId): Builder
    {
        return $this->database->table('apollo_catalog_'.$resource->value)->where('operator_id', $operatorId);
    }

    private function snapshotQuery(CatalogResource $resource, string $operatorId): Builder
    {
        $query = $this->entries($resource, $operatorId)->select('id', 'name', 'active', 'revision');
        if ($resource === CatalogResource::Zone) {
            return $query->addSelect('code');
        }

        return $query->addSelect('type', 'iata_code', 'aliases', 'access_instructions')->selectSub(
            $this->database->table('apollo_catalog_place_zones as assignment')
                ->selectRaw("coalesce(jsonb_agg(jsonb_build_object('zone_id', zone_id, 'starts_on', starts_on, 'ends_on', ends_on) ORDER BY starts_on), '[]'::jsonb)")
                ->whereColumn('assignment.operator_id', 'apollo_catalog_places.operator_id')
                ->whereColumn('assignment.place_id', 'apollo_catalog_places.id'),
            'zone_assignments',
        );
    }

    public function find(CatalogResource $resource, string $operatorId, string $id): ?array
    {
        $row = $this->snapshotQuery($resource, $operatorId)->where('id', $id)->first();

        return $row === null ? null : $this->snapshot($resource, $row);
    }

    public function list(CatalogResource $resource, string $operatorId, array $filters, int $page, string $today): array
    {
        $query = $this->snapshotQuery($resource, $operatorId);
        if (isset($filters['active'])) {
            $query->where('active', $filters['active'] === 'true');
        }
        if (isset($filters['type'])) {
            $query->where('type', $filters['type']);
        }
        if (isset($filters['zone_id'])) {
            $query->whereExists(fn (Builder $assignment) => $assignment->from('apollo_catalog_place_zones as assignment')
                ->whereColumn('assignment.operator_id', 'apollo_catalog_places.operator_id')
                ->whereColumn('assignment.place_id', 'apollo_catalog_places.id')
                ->where('zone_id', $filters['zone_id'])
                ->whereRaw("daterange(starts_on, ends_on, '[)') @> CAST(? AS date)", [$today]));
        }
        if (isset($filters['q'])) {
            $query->where(function (Builder $matching) use ($resource, $filters): void {
                $matching->whereRaw('strpos(normalized_name, apollo_catalog_normalize(?)) > 0', [$filters['q']]);
                if ($resource === CatalogResource::Zone) {
                    $matching->orWhereRaw('strpos(lower(code), apollo_catalog_normalize(?)) > 0', [$filters['q']]);
                } else {
                    $matching->orWhereRaw('strpos(lower(iata_code), apollo_catalog_normalize(?)) > 0', [$filters['q']])
                        ->orWhereRaw('EXISTS (SELECT 1 FROM jsonb_array_elements_text(aliases) AS alias(value)
                            WHERE strpos(apollo_catalog_normalize(alias.value), apollo_catalog_normalize(?)) > 0)', [$filters['q']]);
                }
            });
        }
        $query->orderBy('normalized_name')->orderBy('id');

        return $this->page($query, $page, fn (stdClass $row): array => $this->snapshot($resource, $row));
    }

    public function history(CatalogResource $resource, string $operatorId, string $id, int $page): array
    {
        $query = $this->changes($operatorId)->where('entity', $resource->value)->where('entity_id', $id)
            ->orderByDesc('revision');

        return $this->page($query, $page, $this->change(...));
    }

    private function page(Builder $query, int $page, callable $project): array
    {
        $rows = $query->offset(($page - 1) * Catalog::PAGE_SIZE)->limit(Catalog::PAGE_SIZE + 1)->get();

        return ['data' => $rows->take(Catalog::PAGE_SIZE)->map($project)->all(),
            'page'     => $page, 'has_more' => $page < Catalog::MAX_PAGE && $rows->count() > Catalog::PAGE_SIZE];
    }

    private function snapshot(CatalogResource $resource, stdClass $row): array
    {
        $data = (array) $row;
        if ($resource === CatalogResource::Place) {
            $data['aliases'] = json_decode($row->aliases, true, flags: JSON_THROW_ON_ERROR);
            $data['zone_assignments'] = json_decode($row->zone_assignments, true, flags: JSON_THROW_ON_ERROR);
        }

        return $data;
    }

    private function changes(string $operatorId): Builder
    {
        return $this->database->table('apollo_catalog_changes')->where('operator_id', $operatorId);
    }

    private function change(stdClass $row): array
    {
        return [
            'operation_id' => $row->operation_id, 'actor_user_id' => (int) $row->actor_user_id,
            'entity'       => $row->entity, 'entity_id' => $row->entity_id,
            'before'       => $row->before === null ? null : json_decode($row->before, true, flags: JSON_THROW_ON_ERROR),
            'after'        => json_decode($row->after, true, flags: JSON_THROW_ON_ERROR),
            'occurred_at'  => (new DateTimeImmutable($row->occurred_at))->format('c'),
        ];
    }

    public function previous(string $operatorId, string $operationId): ?array
    {
        $row = $this->changes($operatorId)->where('operation_id', $operationId)->first();

        return $row === null ? null : [...$this->change($row), 'actor_membership_id' => $row->actor_membership_id, 'fingerprint' => $row->fingerprint];
    }

    public function duplicate(CatalogResource $resource, string $operatorId, string $id, array $details): ?string
    {
        $query = $this->entries($resource, $operatorId)->where('id', '<>', $id);
        if ($resource === CatalogResource::Zone) {
            $code = (clone $query)->where('code', $details['code'])->value('id');
        } else {
            $code = isset($details['iata_code']) ? (clone $query)->where('iata_code', $details['iata_code'])->value('id') : null;
            $query->where('type', $details['type']);
        }

        return $code ?? $query->whereRaw('normalized_name = apollo_catalog_normalize(?)', [$details['name']])->value('id');
    }

    public function save(CatalogResource $resource, string $operatorId, string $id, int $revision, array $details): void
    {
        $query = $this->entries($resource, $operatorId)->where('id', $id);
        $values = [...$details, 'revision' => $revision + 1];
        if (isset($values['aliases'])) {
            $values['aliases'] = json_encode($values['aliases'], JSON_THROW_ON_ERROR);
        }
        if ($revision === 0) {
            $this->database->table('apollo_catalog_'.$resource->value)->insert([
                ...$values, 'operator_id' => $operatorId, 'id' => $id,
            ]);
        } elseif ($query->where('revision', $revision)->update($values) !== 1) {
            throw new CatalogConflict;
        }
    }

    public function assign(string $operatorId, string $id, ZoneAssignment $assignment, bool $closePrevious): void
    {
        $table = $this->database->table('apollo_catalog_place_zones');
        if ($closePrevious) {
            $table->where('operator_id', $operatorId)->where('place_id', $id)
                ->whereRaw("daterange(starts_on, ends_on, '[)') @> CAST(? AS date)", [$assignment->startsOn])
                ->update(['ends_on' => $assignment->startsOn]);
        }
        try {
            $this->database->table('apollo_catalog_place_zones')->upsert([
                'operator_id' => $operatorId, 'place_id' => $id, ...$assignment->snapshot(),
            ], ['operator_id', 'place_id', 'starts_on'], ['zone_id', 'ends_on']);
        } catch (QueryException $error) {
            if ($error->getCode() === '23P01') {
                throw new CatalogConflict;
            }
            throw $error;
        }
    }

    public function audit(AuthorizedActor $actor, CatalogCommand $command, ?array $before, array $after, DateTimeImmutable $now): void
    {
        $this->database->table('apollo_catalog_changes')->insert([
            'operator_id'   => $actor->operatorId, 'operation_id' => $command->operationId,
            'actor_user_id' => $actor->userId, 'actor_membership_id' => $actor->membershipId,
            'entity'        => $command->resource->value, 'entity_id' => $command->id, 'fingerprint' => $command->fingerprint(),
            'before'        => $before === null ? null : json_encode($before, JSON_THROW_ON_ERROR),
            'after'         => json_encode($after, JSON_THROW_ON_ERROR),
            'occurred_at'   => $now->format('Y-m-d\TH:i:s.uP'),
        ]);
    }
}
