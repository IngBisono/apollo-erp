<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\BusinessDate;
use Apollo\Finance\Domain\ExchangeRate;
use Apollo\Identity\Contracts\AuthorizedActor;

/** Daily peso rate of the dollar: proposed, approved and frozen by the first entry that uses it. */
final readonly class ExchangeRates
{
    private const ENTITY = 'exchange_rate';

    private const WRITE = ['finance.treasury'];

    public function __construct(private FinanceOperations $operations, private ExchangeRateStore $store) {}

    public function list(array $filters, int $page): array
    {
        return $this->store->list($this->operations->reader()->operatorId, $filters, $page);
    }

    public function find(string $id): array
    {
        return $this->store->find($this->operations->reader()->operatorId, $id) ?? throw new FinanceNotFound;
    }

    public function history(string $id, int $page): array
    {
        $operator = $this->operations->reader()->operatorId;
        if ($this->store->find($operator, $id) === null) {
            throw new FinanceNotFound;
        }

        return $this->operations->history($operator, self::ENTITY, $id, $page);
    }

    public function propose(string $operationId, BusinessDate $date, ExchangeRate $rate): array
    {
        $operation = FinanceOperation::create($operationId, self::ENTITY, 'proposed', ['rate_date' => $date->value, 'rate' => $rate->value]);

        return $this->operations->run($operation, self::WRITE, fn (AuthorizedActor $actor): array => [
            null, $this->store->propose($actor->operatorId, $operationId, $date->value, $rate->value),
        ]);
    }

    /** A corrected rate needs a new approval. */
    public function revise(string $operationId, string $id, int $expectedRevision, ExchangeRate $rate): array
    {
        return $this->change(new FinanceOperation($operationId, self::ENTITY, 'revised', $id, $expectedRevision, ['rate' => $rate->value]),
            static fn (): array => [$rate->value, 'proposed']);
    }

    public function approve(string $operationId, string $id, int $expectedRevision): array
    {
        return $this->change(new FinanceOperation($operationId, self::ENTITY, 'approved', $id, $expectedRevision),
            static fn (array $before): array => $before['status'] === 'proposed' ? [$before['rate'], 'approved'] : throw new FinanceConflict);
    }

    /** @param callable(array): array{string, string} $next Rate and status after the change. */
    private function change(FinanceOperation $operation, callable $next): array
    {
        return $this->operations->run($operation, self::WRITE, function (AuthorizedActor $actor) use ($operation, $next): array {
            $before = $this->store->find($actor->operatorId, $operation->entityId) ?? throw new FinanceNotFound;
            [$rate, $status] = $next($before);

            return [$before, $this->store->change($actor->operatorId, $operation->entityId, $operation->expectedRevision, $rate, $status)];
        });
    }
}
