<?php

declare(strict_types=1);

namespace Apollo\Rates\Application;

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;

/** Permissions, idempotency and revision control shared by every kind of rate. */
final readonly class RateLedger
{
    private const SALE_READ = ['reservations.view', 'sales.view', 'finance.view', 'configuration.manage'];

    private const SALE_WRITE = ['configuration.manage'];

    /** Whoever agrees a cost is not whoever pays it, so paying only allows reading. */
    private const COST_READ = ['operations.costs', 'finance.payable'];

    private const COST_WRITE = ['operations.costs'];

    /**
     * @param  non-empty-list<string>  $read
     * @param  non-empty-list<string>  $write
     */
    private function __construct(private OperatorAccess $access, private ActorNames $actors, private array $read, private array $write) {}

    public static function forSales(OperatorAccess $access, ActorNames $actors): self
    {
        return new self($access, $actors, self::SALE_READ, self::SALE_WRITE);
    }

    public static function forCosts(OperatorAccess $access, ActorNames $actors): self
    {
        return new self($access, $actors, self::COST_READ, self::COST_WRITE);
    }

    public function readableOperator(): string
    {
        return $this->access->authorizeAny($this->read)->operatorId;
    }

    public function find(RateStore $store, string $id): array
    {
        return $store->find($this->readableOperator(), $id) ?? throw new RateNotFound;
    }

    public function history(RateStore $store, string $id, int $page): array
    {
        $operator = $this->readableOperator();
        if ($store->find($operator, $id) === null) {
            throw new RateNotFound;
        }
        $result = $store->history($operator, $id, $page);
        $names = $this->actors->lookup(array_values(array_unique(array_column($result['data'], 'actor_user_id'))));
        $result['data'] = array_map(fn (array $event): array => [...$event, 'actor_name' => $names[$event['actor_user_id']] ?? null], $result['data']);

        return $result;
    }

    /** @param callable(AuthorizedActor, ?array): array $save Validates references and records the change. */
    public function apply(RateStore $store, RateCommand $command, callable $save): array
    {
        $actor = $this->access->authorizeAny($this->write);
        $operator = $actor->operatorId;

        return $store->atomic($operator, $command->operationId, function () use ($actor, $operator, $store, $command, $save): array {
            $current = $this->access->authorizeAny($this->write);
            if ($actor != $current) {
                throw new AccessDenied;
            }
            $previous = $store->previous($operator, $command->operationId);
            if ($previous !== null) {
                if ($previous['actor_user_id'] !== $current->userId || $previous['actor_membership_id'] !== $current->membershipId ||
                    ! hash_equals($previous['fingerprint'], $command->fingerprint())) {
                    throw new RateConflict;
                }

                return $previous['after'];
            }
            $before = $store->find($operator, $command->id);
            if ($before === null && $command->expectedRevision > 0) {
                throw new RateNotFound;
            }
            if (($before['revision'] ?? 0) !== $command->expectedRevision) {
                throw new RateConflict;
            }

            return $save($current, $before);
        });
    }
}
