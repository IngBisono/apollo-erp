<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Finance\Domain\FinanceText;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\AuthorizedActor;
use InvalidArgumentException;

/**
 * Second-person approval. The requester is recognized by user, so another membership of the same person cannot
 * decide. Approving executes the action in the same transaction.
 */
final readonly class Approvals
{
    private const ENTITY = 'approval';

    private const REQUEST = ['finance.treasury'];

    private const DECIDE = ['finance.refund', 'approvals.manager'];

    /** @var array<string, ApprovedAction> */
    private array $actions;

    /** @param iterable<ApprovedAction> $actions */
    public function __construct(private FinanceOperations $operations, private ApprovalStore $store, private ActorNames $actors, iterable $actions)
    {
        $byKind = [];
        foreach ($actions as $action) {
            $byKind[$action->kind()] = $action;
        }
        $this->actions = $byKind;
    }

    public function list(array $filters, int $page): array
    {
        $actor = $this->operations->reader();
        $result = $this->store->list($actor->operatorId, $actor->branchId, $filters, $page);
        $names = $this->actors->lookup(array_values(array_unique(array_filter([
            ...array_column($result['data'], 'requested_by_user_id'), ...array_column($result['data'], 'decided_by_user_id'),
        ]))));
        $result['data'] = array_map(static fn (array $approval): array => [...$approval,
            'requested_by_name' => $names[$approval['requested_by_user_id']] ?? null, 'decided_by_name' => $names[$approval['decided_by_user_id']] ?? null,
        ], $result['data']);

        return $result;
    }

    /**
     * @param  non-empty-list<string>  $capabilities  Who may ask for it.
     * @param  bool  $operatorWide  Rejects a member limited to one branch.
     */
    public function request(string $operationId, string $kind, string $subjectId, int $subjectRevision, string $reason,
        array $capabilities = self::REQUEST, bool $operatorWide = true): array
    {
        $action = $this->action($kind);
        $reason = FinanceText::line($reason, 500);
        $operation = FinanceOperation::create($operationId, self::ENTITY, 'requested',
            ['kind' => $kind, 'subject_id' => $subjectId, 'subject_revision' => $subjectRevision, 'reason' => $reason]);

        return $this->operations->run($operation, $capabilities, fn (AuthorizedActor $actor): array => [null, $this->store->request($actor,
            $operationId, $kind, $subjectId, $subjectRevision, $action->describe($actor->operatorId, $subjectId, $subjectRevision), $reason)], $operatorWide);
    }

    public function decide(string $operationId, string $id, int $expectedRevision, bool $approve): array
    {
        $status = $approve ? 'approved' : 'rejected';

        return $this->operations->run(new FinanceOperation($operationId, self::ENTITY, $status, $id, $expectedRevision), self::DECIDE,
            function (AuthorizedActor $actor) use ($operationId, $id, $expectedRevision, $status, $approve): array {
                $before = $this->store->find($actor->operatorId, $id) ?? throw new FinanceNotFound;
                if ($before['requested_by_user_id'] === $actor->userId) {
                    throw new AccessDenied;
                }
                $after = $this->store->decide($actor, $id, $expectedRevision, $status);
                if ($approve) {
                    $this->action($before['kind'])->execute($actor, $operationId, $after);
                }

                return [$before, $after];
            });
    }

    private function action(string $kind): ApprovedAction
    {
        return $this->actions[$kind] ?? throw new InvalidArgumentException('Unknown approval kind.');
    }
}
