<?php

declare(strict_types=1);

namespace Apollo\Operations\Application;

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Operations\Domain\DriverProjection;
use Apollo\Operations\Domain\FleetKind;
use Apollo\Operations\Domain\OperationText;

final readonly class Fleet
{
    public const PAGE_SIZE = 50;

    public const HISTORY_PAGE_SIZE = 25;

    public const MAX_PAGE = 1000;

    private const VIEW = ['operations.view'];

    private const DISPATCH = ['operations.dispatch'];

    public function __construct(
        private OperatorAccess $access,
        private ActorNames $actors,
        private FleetStore $store,
    ) {}

    /**
     * @param  array{q?: string, active?: bool}  $filters
     * @return array{data: list<array<string, mixed>>, page: int, has_more: bool}
     */
    public function list(FleetKind $kind, array $filters, int $page): array
    {
        $actor = $this->access->authorizeAny(self::VIEW);
        $result = $this->store->list($actor->operatorId, $kind, $filters, $page);
        if ($kind === FleetKind::Driver) {
            $canDispatch = $actor->allows('operations.dispatch');
            $result['data'] = array_map(
                static fn (array $driver): array => DriverProjection::forReader($driver, $canDispatch),
                $result['data'],
            );
        }

        return $result;
    }

    /** @return array<string, mixed> */
    public function find(FleetKind $kind, string $id): array
    {
        $actor = $this->access->authorizeAny(self::VIEW);
        $record = (OperationText::isId($id) ? $this->store->find($actor->operatorId, $kind, $id) : null) ?? throw new OperationNotFound;

        return $kind === FleetKind::Driver ? DriverProjection::forReader($record, $actor->allows('operations.dispatch')) : $record;
    }

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function history(FleetKind $kind, string $id, int $page): array
    {
        $actor = $this->access->authorizeAny(self::VIEW);
        $operator = $actor->operatorId;
        if (! OperationText::isId($id) || $this->store->find($operator, $kind, $id) === null) {
            throw new OperationNotFound;
        }
        $result = $this->store->history($operator, $kind, $id, $page);
        $names = $this->actors->lookup(array_values(array_unique(array_column($result['data'], 'actor_user_id'))));
        $canDispatch = $actor->allows('operations.dispatch');
        $result['data'] = array_map(static function (array $change) use ($kind, $names, $canDispatch): array {
            $withActor = [
                ...$change,
                'actor_name' => $names[$change['actor_user_id']] ?? null,
            ];

            return $kind === FleetKind::Driver ? DriverProjection::historyForReader($withActor, $canDispatch) : $withActor;
        }, $result['data']);

        return $result;
    }

    /** @return array<string, mixed> */
    public function apply(FleetCommand $command): array
    {
        $actor = $this->access->authorizeAny(self::DISPATCH);
        $operator = $actor->operatorId;
        $kind = $command->input->kind();

        return $this->store->atomic($operator, $command->operationId, function () use ($actor, $operator, $kind, $command): array {
            $current = $this->access->authorizeAny(self::DISPATCH);
            if ($actor != $current) {
                throw new AccessDenied;
            }

            $previous = $this->store->previous($operator, $command->operationId);
            if ($previous !== null) {
                if ($previous['actor_user_id'] !== $current->userId || $previous['actor_membership_id'] !== $current->membershipId
                    || $previous['entity'] !== $kind->value || ! hash_equals($previous['fingerprint'], $command->fingerprint())) {
                    throw new OperationConflict;
                }

                return $previous['after'];
            }

            $before = $this->store->lock($operator, $kind, $command->id);
            if ($command->expectedRevision === 0) {
                if ($before !== null) {
                    throw new OperationConflict;
                }
            } elseif (($before ?? throw new OperationNotFound)['revision'] !== $command->expectedRevision) {
                throw new OperationConflict;
            }

            return $this->store->save($current, $command, $before);
        });
    }
}
