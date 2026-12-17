<?php

declare(strict_types=1);

namespace Apollo\Rates\Application;

use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Rates\Contracts\TransferRateSearch;
use InvalidArgumentException;

final readonly class TransferRates
{
    public const PAGE_SIZE = 25;

    public const MAX_PAGE = 1000;

    private const READ = ['reservations.view', 'sales.view', 'finance.view', 'configuration.manage'];

    private const WRITE = ['configuration.manage'];

    public function __construct(
        private OperatorAccess $access,
        private ActorNames $actors,
        private TransferRateStore $store,
        private CatalogDirectory $catalog,
        private ResolveTransferRates $resolver,
    ) {}

    public function list(array $filters, int $page): array
    {
        $operator = $this->access->authorizeAny(self::READ)->operatorId;

        return $this->store->list($operator, $filters, $page,
            $this->catalog->orderedHubIds($operator), $this->catalog->orderedZoneIds($operator));
    }

    public function find(string $id): array
    {
        $operator = $this->access->authorizeAny(self::READ)->operatorId;

        return $this->store->find($operator, $id) ?? throw new RateNotFound;
    }

    public function history(string $id, int $page): array
    {
        $operator = $this->access->authorizeAny(self::READ)->operatorId;
        if ($this->store->find($operator, $id) === null) {
            throw new RateNotFound;
        }
        $result = $this->store->history($operator, $id, $page);
        $names = $this->actors->lookup(array_values(array_unique(array_column($result['data'], 'actor_user_id'))));
        $result['data'] = array_map(fn (array $event): array => [...$event, 'actor_name' => $names[$event['actor_user_id']] ?? null], $result['data']);

        return $result;
    }

    public function options(TransferRateSearch $search): array
    {
        $operator = $this->access->authorizeAny(self::READ)->operatorId;

        return $this->resolver->options($operator, $search);
    }

    public function apply(TransferRateCommand $command): array
    {
        $actor = $this->access->authorizeAny(self::WRITE);
        $operator = $actor->operatorId;

        return $this->store->atomic($operator, $command->operationId, function () use ($actor, $operator, $command): array {
            $current = $this->access->authorizeAny(self::WRITE);
            if ($actor != $current) {
                throw new AccessDenied;
            }
            $previous = $this->store->previous($operator, $command->operationId);
            if ($previous !== null) {
                if ($previous['actor_user_id'] !== $current->userId || $previous['actor_membership_id'] !== $current->membershipId ||
                    ! hash_equals($previous['fingerprint'], $command->fingerprint())) {
                    throw new RateConflict;
                }

                return $previous['after'];
            }
            $before = $this->store->find($operator, $command->id);
            if ($before === null && $command->expectedRevision > 0) {
                throw new RateNotFound;
            }
            if (($before['revision'] ?? 0) !== $command->expectedRevision) {
                throw new RateConflict;
            }
            $this->validateReferences($operator, $command, $before);

            return $this->store->save($current, $command, $before);
        });
    }

    private function validateReferences(string $operator, TransferRateCommand $command, ?array $before): void
    {
        $terms = $command->terms;
        // A rate can still be withdrawn after its references have been deactivated.
        $validateAll = $terms->active || $before === null;
        if ((($validateAll || $before['origin_id'] !== $terms->originId)
                && ! $this->resolver->activeHub($operator, $terms->originId, $terms->startsOn))
            || (($validateAll || $before['zone_id'] !== $terms->zoneId) && ! $this->catalog->zoneActive($operator, $terms->zoneId))
            || ($terms->agencyId !== null && ($validateAll || $before['agency_id'] !== $terms->agencyId)
                && ! $this->resolver->activeAgency($operator, $terms->agencyId))) {
            throw new InvalidArgumentException('Invalid transfer rate references.');
        }
    }
}
