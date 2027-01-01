<?php

declare(strict_types=1);

namespace Apollo\Finance\Infrastructure;

use Apollo\Finance\Application\OperationLog;
use Apollo\Finance\Application\PaymentTermsCommand;
use Apollo\Finance\Application\PaymentTermStore;
use Apollo\Identity\Contracts\AuthorizedActor;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;
use stdClass;

final readonly class PostgresPaymentTermStore implements PaymentTermStore
{
    public function __construct(private ConnectionInterface $database) {}

    public function atomic(string $operator, callable $work): mixed
    {
        return $this->database->transaction(function () use ($operator, $work): mixed {
            $this->database->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['apollo.finance.payment-terms.'.$operator]);

            return $work();
        }, 3);
    }

    public function hold(string $operator): void
    {
        $this->database->select('SELECT pg_advisory_xact_lock_shared(hashtextextended(?, 0))', ['apollo.finance.payment-terms.'.$operator]);
    }

    public function current(string $operator): ?array
    {
        $row = $this->rows($operator)->orderByDesc('revision')->first();

        return $row === null ? null : $this->settings($row);
    }

    public function saved(string $operator, string $operationId): ?array
    {
        $row = $this->rows($operator)->where('operation_id', $operationId)->first();

        return $row === null ? null : [
            'settings'            => $this->settings($row),
            'fingerprint'         => $row->fingerprint,
            'actor_user_id'       => (int) $row->actor_user_id,
            'actor_membership_id' => $row->actor_membership_id,
        ];
    }

    public function add(AuthorizedActor $actor, PaymentTermsCommand $command): array
    {
        $values = [
            'revision'     => $command->expectedRevision + 1,
            'default_days' => $command->draft->defaultDays,
            'agencies'     => json_encode($command->draft->agencies, JSON_THROW_ON_ERROR),
            'occurred_at'  => gmdate('c'),
        ];
        $this->database->table('apollo_finance_payment_terms')->insert([
            'operator_id'         => $actor->operatorId,
            'revision'            => $values['revision'],
            'operation_id'        => $command->operationId,
            'fingerprint'         => $command->fingerprint(),
            'default_days'        => $values['default_days'],
            'agencies'            => $values['agencies'],
            'actor_user_id'       => $actor->userId,
            'actor_membership_id' => $actor->membershipId,
            'occurred_at'         => $values['occurred_at'],
        ]);

        return $this->settings((object) $values);
    }

    public function history(string $operator, int $page): array
    {
        // One more row than shown: it is also the previous revision of the last one.
        $rows = $this->database->table('apollo_finance_payment_terms')
            ->where('operator_id', $operator)
            ->orderByDesc('revision')
            ->offset(($page - 1) * OperationLog::PAGE_SIZE)
            ->limit(OperationLog::PAGE_SIZE + 1)
            ->get(['revision', 'operation_id', 'actor_user_id', 'occurred_at', 'default_days', 'agencies'])
            ->all();
        $data = [];
        foreach (array_slice($rows, 0, OperationLog::PAGE_SIZE) as $index => $row) {
            $data[] = [
                'operation_id'  => $row->operation_id,
                'actor_user_id' => (int) $row->actor_user_id,
                'before'        => isset($rows[$index + 1]) ? $this->snapshot($rows[$index + 1]) : null,
                'after'         => $this->snapshot($row),
                'occurred_at'   => self::instant($row->occurred_at),
            ];
        }

        return PostgresOperationLog::page($data, $page);
    }

    private function rows(string $operator): Builder
    {
        return $this->database->table('apollo_finance_payment_terms')
            ->where('operator_id', $operator)
            ->select(['revision', 'default_days', 'agencies', 'occurred_at', 'fingerprint', 'actor_user_id', 'actor_membership_id']);
    }

    /** @return array{revision: int, default_days: ?int, agencies: list<array{agency_id: string, days: int}>, saved_at: string} */
    private function settings(stdClass $row): array
    {
        return [
            'revision'     => (int) $row->revision,
            'default_days' => $row->default_days === null ? null : (int) $row->default_days,
            'agencies'     => json_decode($row->agencies, true, flags: JSON_THROW_ON_ERROR),
            'saved_at'     => self::instant($row->occurred_at),
        ];
    }

    /** @return array{revision: int, default_days: ?int, agencies: list<array{agency_id: string, days: int}>} */
    private function snapshot(stdClass $row): array
    {
        return [
            'revision'     => (int) $row->revision,
            'default_days' => $row->default_days === null ? null : (int) $row->default_days,
            'agencies'     => json_decode($row->agencies, true, flags: JSON_THROW_ON_ERROR),
        ];
    }

    private static function instant(string $value): string
    {
        return (new DateTimeImmutable($value))->setTimezone(new DateTimeZone('UTC'))->format('c');
    }
}
