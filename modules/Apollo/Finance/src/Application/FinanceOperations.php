<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;

/** Permissions, idempotency and audit shared by every finance command. */
final readonly class FinanceOperations
{
    public const VIEW = ['finance.view'];

    public function __construct(private OperatorAccess $access, private ActorNames $actors, private OperationLog $log) {}

    /** @param non-empty-list<string> $capabilities */
    public function reader(array $capabilities = self::VIEW): AuthorizedActor
    {
        return $this->access->authorizeAny($capabilities);
    }

    /**
     * @param  non-empty-list<string>  $capabilities
     * @param  callable(AuthorizedActor): array{?array, array}  $change  Returns the record before and after the command.
     * @param  bool  $operatorWide  Rejects a member limited to one branch.
     */
    public function run(FinanceOperation $operation, array $capabilities, callable $change, bool $operatorWide = true): array
    {
        $actor = $this->access->authorizeAny($capabilities);
        if ($operatorWide && $actor->branchId !== null) {
            throw new AccessDenied;
        }

        return $this->log->atomic($actor->operatorId, $operation->operationId, function () use ($actor, $operation, $capabilities, $change): array {
            // The membership may have changed while waiting for the lock.
            if ($actor != $this->access->authorizeAny($capabilities)) {
                throw new AccessDenied;
            }
            $previous = $this->log->previous($actor->operatorId, $operation->operationId);
            if ($previous !== null) {
                if ($previous['actor_user_id'] !== $actor->userId || $previous['actor_membership_id'] !== $actor->membershipId
                    || ! hash_equals($previous['fingerprint'], $operation->fingerprint())) {
                    throw new FinanceConflict;
                }

                return $previous['after'];
            }
            [$before, $after] = $change($actor);
            $this->log->record($actor, $operation, $before, $after);

            return $after;
        });
    }

    /** @param array{?array<string, mixed>, array<string, mixed>} $change Before and after, inside the transaction of another command. */
    public function record(AuthorizedActor $actor, FinanceOperation $operation, array $change): void
    {
        $this->log->record($actor, $operation, $change[0], $change[1]);
    }

    public function history(string $operator, string $entity, string $entityId, int $page): array
    {
        $result = $this->log->history($operator, $entity, $entityId, $page);
        $names = $this->actors->lookup(array_values(array_unique(array_column($result['data'], 'actor_user_id'))));
        $result['data'] = array_map(static fn (array $event): array => [...$event, 'actor_name' => $names[$event['actor_user_id']] ?? null], $result['data']);

        return $result;
    }
}
