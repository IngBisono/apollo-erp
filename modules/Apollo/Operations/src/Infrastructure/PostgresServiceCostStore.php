<?php

declare(strict_types=1);

namespace Apollo\Operations\Infrastructure;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Operations\Application\Operations;
use Apollo\Operations\Application\ServiceCostStore;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use stdClass;

final readonly class PostgresServiceCostStore implements ServiceCostStore
{
    private const DOCUMENTS = ['basis', 'lines', 'candidates'];

    public function __construct(private ConnectionInterface $database) {}

    public function current(string $operator, array $serviceIds): array
    {
        if ($serviceIds === []) {
            return [];
        }
        // One array binding stays under PostgreSQL's parameter limit whatever the period.
        $rows = $this->database->select('SELECT DISTINCT ON (service_id) * FROM apollo_operations_service_costs
            WHERE operator_id = ? AND service_id = ANY (?::uuid[]) ORDER BY service_id, revision DESC',
            [$operator, '{'.implode(',', $serviceIds).'}']);

        // A recalculation points to the original decision, but is signed by whoever changed the service.
        return array_column(array_map(static fn (stdClass $row): array => [
            ...self::entry($row),
            'choice_revision' => $row->fingerprint !== null ? (int) $row->revision : $row->choice_revision,
        ], $rows), null, 'service_id');
    }

    public function append(string $operator, string $serviceId, int $revision, string $missionId, int $missionRevision, array $entry, ?array $author = null): void
    {
        foreach (self::DOCUMENTS as $document) {
            $entry[$document] = $entry[$document] === null ? null : json_encode($entry[$document], JSON_THROW_ON_ERROR);
        }
        $this->database->table('apollo_operations_service_costs')->insert([
            'operator_id'      => $operator,
            'service_id'       => $serviceId,
            'revision'         => $revision,
            'mission_id'       => $missionId,
            'mission_revision' => $missionRevision,
            'committed_at'     => $author['committed_at'] ?? $this->database->table('apollo_operations_mission_events')
                ->where('operator_id', $operator)->where('mission_id', $missionId)->where('revision', $missionRevision)->value('occurred_at'),
            ...$entry,
            ...$author ?? [],
        ]);
    }

    public function recordRepeat(AuthorizedActor $actor, string $operationId, string $serviceId, int $revision, string $fingerprint): void
    {
        $this->database->table('apollo_operations_cost_repeats')->insert([
            'operator_id'         => $actor->operatorId,
            'operation_id'        => $operationId,
            'service_id'          => $serviceId,
            'revision'            => $revision,
            'actor_user_id'       => $actor->userId,
            'actor_membership_id' => $actor->membershipId,
            'fingerprint'         => $fingerprint,
        ]);
    }

    public function recorded(string $operator, string $serviceId, string $operationId): ?array
    {
        $repeat = $this->database->table('apollo_operations_cost_repeats')
            ->where('operator_id', $operator)->where('service_id', $serviceId)->where('operation_id', $operationId)
            ->select('revision');
        $row = $this->signed($operator, $serviceId)
            ->where(static fn (Builder $query) => $query->where('cost.operation_id', $operationId)->orWhere('cost.revision', '=', $repeat))
            ->first();

        return $row === null ? null : self::signedEntry($row);
    }

    public function history(string $operator, string $serviceId, int $page): array
    {
        $rows = $this->signed($operator, $serviceId)
            ->orderByDesc('cost.revision')
            ->offset(($page - 1) * Operations::EVENTS_PAGE_SIZE)
            ->limit(Operations::EVENTS_PAGE_SIZE + 1)
            ->get();

        return [
            'data'     => $rows->take(Operations::EVENTS_PAGE_SIZE)->map(self::signedEntry(...))->all(),
            'page'     => $page,
            'has_more' => $page < Operations::MAX_PAGE && $rows->count() > Operations::EVENTS_PAGE_SIZE,
        ];
    }

    private function signed(string $operator, string $serviceId): Builder
    {
        return $this->database->table('apollo_operations_service_costs as cost')
            ->join('apollo_operations_mission_events as event', function ($join): void {
                $join->on('event.operator_id', '=', 'cost.operator_id')
                    ->on('event.mission_id', '=', 'cost.mission_id')
                    ->on('event.revision', '=', 'cost.mission_revision');
            })
            ->where('cost.operator_id', $operator)
            ->where('cost.service_id', $serviceId)
            ->select('cost.*')
            ->selectRaw('COALESCE(cost.actor_user_id, event.actor_user_id) AS signed_by');
    }

    /** @return array<string, mixed> */
    private static function signedEntry(stdClass $row): array
    {
        $entry = [
            ...self::entry($row),
            'chosen'        => $row->fingerprint !== null,
            'reason'        => $row->unrated_reason ?? $row->reason,
            'actor_user_id' => (int) $row->signed_by,
        ];
        unset($entry['service_id']);

        return $entry;
    }

    /** @return array<string, mixed> */
    private static function entry(stdClass $row): array
    {
        $entry = [
            'service_id'      => (string) $row->service_id,
            'revision'        => (int) $row->revision,
            'status'          => (string) $row->status,
            'supplier_id'     => $row->supplier_id,
            'service_date'    => $row->service_date,
            'rate_id'         => $row->rate_id,
            'rate_revision'   => $row->rate_revision === null ? null : (int) $row->rate_revision,
            'currency'        => $row->currency,
            'amount'          => $row->amount,
            'quantity_source' => $row->quantity_source,
            'committed_at'    => (new DateTimeImmutable((string) $row->committed_at))->setTimezone(new DateTimeZone('UTC'))->format('c'),
        ];
        foreach (self::DOCUMENTS as $document) {
            $entry[$document] = $row->{$document} === null ? null : json_decode((string) $row->{$document}, true, flags: JSON_THROW_ON_ERROR);
        }

        return $entry;
    }
}
