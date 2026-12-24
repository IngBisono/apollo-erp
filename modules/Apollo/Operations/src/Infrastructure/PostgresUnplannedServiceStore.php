<?php

declare(strict_types=1);

namespace Apollo\Operations\Infrastructure;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Operations\Application\OperationConflict;
use Apollo\Operations\Application\Operations;
use Apollo\Operations\Application\UnplannedServiceStore;
use Apollo\Operations\Domain\MissionState;
use Apollo\Operations\Domain\OperationClock;
use Apollo\Operations\Domain\OperationServiceProjection;
use Apollo\Operations\Domain\UnplannedServiceInput;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use Illuminate\Database\QueryException;
use Illuminate\Support\Str;
use stdClass;

final readonly class PostgresUnplannedServiceStore implements UnplannedServiceStore
{
    public function __construct(private ConnectionInterface $database, private OperationClock $clock) {}

    public function register(AuthorizedActor $actor, string $operationId, string $fingerprint, UnplannedServiceInput $input, string $kind): void
    {
        $keys = ['operator_id' => $actor->operatorId];
        $missionId = (string) Str::uuid();
        $mission = [...MissionState::UNASSIGNED, 'execution_status' => 'pending', 'revision' => 1];
        $event = [
            ...$keys,
            'operation_id'        => $operationId,
            'actor_user_id'       => $actor->userId,
            'actor_membership_id' => $actor->membershipId,
            'fingerprint'         => $fingerprint,
            'occurred_at'         => $this->clock->now()->setTimezone(new DateTimeZone('UTC'))->format('c'),
        ];

        $this->unique(function () use ($actor, $operationId, $input, $kind, $keys, $missionId, $mission, $event): void {
            $this->table('services')->insert([
                ...$keys, 'id' => $operationId, 'service_type' => 'transfer', 'origin' => $input->origin->value, 'branch_id' => $actor->branchId,
            ]);
            $this->table('unplanned_services')->insert([
                ...$keys,
                'service_id' => $operationId,
                'kind'       => $kind,
                ...$input->toArray(),
                'evidence_kinds' => json_encode($input->evidenceKinds, JSON_THROW_ON_ERROR),
            ]);
            $this->table('regularizations')->insert([...$keys, 'service_id' => $operationId, 'status' => 'pending', 'revision' => 1]);
            $this->table('missions')->insert([...$keys, 'id' => $missionId, 'service_type' => 'transfer', 'branch_id' => $actor->branchId, ...$mission]);
            $this->table('mission_services')->insert([...$keys, 'mission_id' => $missionId, 'service_id' => $operationId, 'position' => 1]);
            foreach (['pickup', 'dropoff'] as $index => $type) {
                $this->table('mission_stops')->insert([
                    ...$keys, 'id' => (string) Str::uuid(), 'mission_id' => $missionId, 'service_id' => $operationId,
                    'position'     => $index + 1, 'stop_type' => $type,
                ]);
            }
            $this->table('mission_events')->insert([
                ...$event,
                'mission_id' => $missionId,
                'event_type' => 'mission_created',
                'after'      => json_encode(OperationServiceProjection::eventState($mission), JSON_THROW_ON_ERROR),
            ]);
            $this->table('regularization_events')->insert([
                ...$event,
                'service_id' => $operationId,
                'reason'     => $input->authorizationReason,
                'after'      => json_encode(self::state(['status' => 'pending', 'resolution' => null, 'revision' => 1], null), JSON_THROW_ON_ERROR),
            ]);
        });
    }

    public function lockRegularization(string $operator, string $serviceId): ?array
    {
        $row = $this->table('regularizations')->where('operator_id', $operator)->where('service_id', $serviceId)->lockForUpdate()->first();

        return $row === null ? null : [
            'status'            => (string) $row->status,
            'resolution'        => $row->resolution === null ? null : (string) $row->resolution,
            'linked_service_id' => $row->linked_service_id === null ? null : (string) $row->linked_service_id,
            'revision'          => (int) $row->revision,
        ];
    }

    public function lockMission(string $operator, string $serviceId): void
    {
        $this->table('missions')->where('operator_id', $operator)
            ->whereIn('id', $this->table('mission_services')->where('operator_id', $operator)->where('service_id', $serviceId)->select('mission_id'))
            ->lockForUpdate()->first();
    }

    public function routeServiceId(string $operator, string $routeId): ?string
    {
        $id = $this->table('services')->where('operator_id', $operator)->where('route_id', $routeId)->value('id');

        return $id === null ? null : (string) $id;
    }

    public function saveRegularization(
        AuthorizedActor $actor,
        string $operationId,
        string $fingerprint,
        string $serviceId,
        string $reason,
        array $before,
        array $after,
        ?array $linkBefore,
        ?array $linkAfter,
    ): void {
        $this->unique(function () use ($actor, $operationId, $fingerprint, $serviceId, $reason, $before, $after, $linkBefore, $linkAfter): void {
            if ($this->table('regularizations')->where('operator_id', $actor->operatorId)->where('service_id', $serviceId)
                ->where('revision', $before['revision'])->update($after) !== 1) {
                throw new OperationConflict;
            }
            $this->table('regularization_events')->insert([
                'operator_id'         => $actor->operatorId,
                'operation_id'        => $operationId,
                'service_id'          => $serviceId,
                'actor_user_id'       => $actor->userId,
                'actor_membership_id' => $actor->membershipId,
                'fingerprint'         => $fingerprint,
                'reason'              => $reason,
                'before'              => json_encode(self::state($before, $linkBefore), JSON_THROW_ON_ERROR),
                'after'               => json_encode(self::state($after, $linkAfter), JSON_THROW_ON_ERROR),
                'occurred_at'         => $this->clock->now()->setTimezone(new DateTimeZone('UTC'))->format('c'),
            ]);
        });
    }

    public function regularizationEvents(string $operator, string $serviceId, int $page): array
    {
        $rows = $this->table('regularization_events')
            ->where('operator_id', $operator)
            ->where('service_id', $serviceId)
            ->orderByDesc('revision')
            ->offset(($page - 1) * Operations::EVENTS_PAGE_SIZE)
            ->limit(Operations::EVENTS_PAGE_SIZE + 1)
            ->get();

        return [
            'data' => $rows->take(Operations::EVENTS_PAGE_SIZE)->map(static fn (stdClass $row): array => [
                'operation_id'  => (string) $row->operation_id,
                'actor_user_id' => (int) $row->actor_user_id,
                'reason'        => (string) $row->reason,
                'before'        => $row->before === null ? null : json_decode((string) $row->before, true, flags: JSON_THROW_ON_ERROR),
                'after'         => json_decode((string) $row->after, true, flags: JSON_THROW_ON_ERROR),
                'occurred_at'   => (new DateTimeImmutable((string) $row->occurred_at))->setTimezone(new DateTimeZone('UTC'))->format('c'),
            ])->all(),
            'page'     => $page,
            'has_more' => $page < Operations::MAX_PAGE && $rows->count() > Operations::EVENTS_PAGE_SIZE,
        ];
    }

    /**
     * @param  array{status: string, resolution: ?string, revision: int}  $regularization
     * @param  ?array{route_id: string, reservation_id: string}  $link
     * @return array<string, mixed>
     */
    private static function state(array $regularization, ?array $link): array
    {
        return [
            'status'         => $regularization['status'],
            'resolution'     => $regularization['resolution'],
            'route_id'       => $link['route_id'] ?? null,
            'reservation_id' => $link['reservation_id'] ?? null,
            'revision'       => $regularization['revision'],
        ];
    }

    private function unique(callable $work): void
    {
        try {
            $work();
        } catch (QueryException $error) {
            throw $error->getCode() === '23505' ? new OperationConflict : $error;
        }
    }

    private function table(string $name): Builder
    {
        return $this->database->table('apollo_operations_'.$name);
    }
}
