<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\AccountingMonth;
use Apollo\Identity\Contracts\AuthorizedActor;

/** Accounting months. Nothing is posted outside an open one, and a closed one only opens again with a second person. */
final readonly class Periods implements ApprovedAction
{
    public const REOPENING = 'period_reopening';

    private const ENTITY = 'period';

    private const WRITE = ['finance.treasury'];

    public function __construct(private FinanceOperations $operations, private PeriodStore $store) {}

    public function list(array $filters, int $page): array
    {
        return $this->store->list($this->operations->reader()->operatorId, $filters, $page);
    }

    public function history(string $id, int $page): array
    {
        $operator = $this->operations->reader()->operatorId;
        if ($this->store->find($operator, $id) === null) {
            throw new FinanceNotFound;
        }

        return $this->operations->history($operator, self::ENTITY, $id, $page);
    }

    public function open(string $operationId, AccountingMonth $month): array
    {
        return $this->operations->run(FinanceOperation::create($operationId, self::ENTITY, 'opened', ['month' => $month->value]), self::WRITE,
            fn (AuthorizedActor $actor): array => [null, $this->store->open($actor->operatorId, $operationId, $month->value)]);
    }

    public function close(string $operationId, string $id, int $expectedRevision): array
    {
        return $this->operations->run(new FinanceOperation($operationId, self::ENTITY, 'closed', $id, $expectedRevision), self::WRITE,
            fn (AuthorizedActor $actor): array => $this->change($actor->operatorId, $id, $expectedRevision, 'open', 'closed'));
    }

    public function kind(): string
    {
        return self::REOPENING;
    }

    public function describe(string $operator, string $subjectId, int $subjectRevision): string
    {
        $period = $this->store->find($operator, $subjectId) ?? throw new FinanceNotFound;
        if ($period['status'] !== 'closed' || $period['revision'] !== $subjectRevision) {
            throw new FinanceConflict;
        }

        return $period['month'];
    }

    public function execute(AuthorizedActor $actor, string $operationId, array $approval): void
    {
        $operation = FinanceOperation::derived($operationId, self::ENTITY, 'reopened', $approval['subject_id'], $approval['subject_revision'],
            ['approval_id' => $approval['id']]);
        $this->operations->record($actor, $operation,
            $this->change($actor->operatorId, $approval['subject_id'], $approval['subject_revision'], 'closed', 'open'));
    }

    /** @return array{array<string, mixed>, array<string, mixed>} */
    private function change(string $operator, string $id, int $expectedRevision, string $from, string $to): array
    {
        $before = $this->store->find($operator, $id) ?? throw new FinanceNotFound;
        if ($before['status'] !== $from) {
            throw new FinanceConflict;
        }

        return [$before, $this->store->change($operator, $id, $expectedRevision, $to)];
    }
}
