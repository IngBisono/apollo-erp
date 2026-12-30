<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Application\FinanceOperation;
use Apollo\Finance\Application\OperationLog;
use Apollo\Identity\Contracts\AuthorizedActor;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use stdClass;

final readonly class PostgresOperationLog implements OperationLog
{
    public function __construct(private ConnectionInterface $database) {}

    public function atomic(string $operator, string $operationId, callable $work): array
    {
        return $this->database->transaction(function () use ($operator, $operationId, $work): array {
            $this->database->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['apollo.finance.'.$operator.'.'.$operationId]);

            return $work();
        }, 3);
    }

    public function previous(string $operator, string $operationId): ?array
    {
        $row = $this->operations($operator)->where('operation_id', $operationId)->first();

        return $row === null ? null : [
            'actor_user_id' => (int) $row->actor_user_id, 'actor_membership_id' => $row->actor_membership_id,
            'fingerprint'   => $row->fingerprint, 'after' => $this->decode($row->after),
        ];
    }

    public function record(AuthorizedActor $actor, FinanceOperation $operation, ?array $before, array $after): void
    {
        $this->database->table('apollo_finance_operations')->insert([
            'operator_id'   => $actor->operatorId, 'operation_id' => $operation->operationId,
            'entity'        => $operation->entity, 'entity_id' => $operation->entityId, 'action' => $operation->action,
            'actor_user_id' => $actor->userId, 'actor_membership_id' => $actor->membershipId,
            'fingerprint'   => $operation->fingerprint(), 'occurred_at' => gmdate('c'),
            'before'        => $before === null ? null : json_encode($before, JSON_THROW_ON_ERROR),
            'after'         => json_encode($after, JSON_THROW_ON_ERROR),
        ]);
    }

    public function history(string $operator, string $entity, string $entityId, int $page): array
    {
        $rows = $this->operations($operator)->where('entity', $entity)->where('entity_id', $entityId)->orderByDesc('revision')
            ->offset(($page - 1) * self::PAGE_SIZE)->limit(self::PAGE_SIZE + 1)->get();

        return self::page($rows->map(fn (stdClass $row): array => [
            'operation_id' => $row->operation_id, 'action' => $row->action, 'actor_user_id' => (int) $row->actor_user_id,
            'before'       => $row->before === null ? null : $this->decode($row->before), 'after' => $this->decode($row->after),
            'occurred_at'  => (new DateTimeImmutable($row->occurred_at))->setTimezone(new DateTimeZone('UTC'))->format('c'),
        ])->all(), $page);
    }

    public static function page(array $rows, int $page): array
    {
        return ['data' => array_slice($rows, 0, self::PAGE_SIZE), 'page' => $page,
            'has_more' => $page < self::MAX_PAGE && count($rows) > self::PAGE_SIZE];
    }

    /** @param array{from?: string, to?: string} $filters */
    public static function betweenDates(Builder $query, string $column, array $filters): void
    {
        foreach (['from' => '>=', 'to' => '<='] as $bound => $comparison) {
            if (isset($filters[$bound])) {
                $query->where($column, $comparison, $filters[$bound]);
            }
        }
    }

    private function decode(string $snapshot): array
    {
        return json_decode($snapshot, true, flags: JSON_THROW_ON_ERROR);
    }

    private function operations(string $operator): Builder
    {
        return $this->database->table('apollo_finance_operations')->where('operator_id', $operator);
    }
}
