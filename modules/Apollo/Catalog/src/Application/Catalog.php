<?php

declare(strict_types=1);

namespace Apollo\Catalog\Application;

use Apollo\Catalog\Domain\CatalogConflict;
use Apollo\Catalog\Domain\CatalogResource;
use Apollo\Catalog\Domain\PlaceType;
use Apollo\Catalog\Domain\ZoneAssignment;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\OperatorCatalogAccess;
use DateTimeImmutable;
use DateTimeZone;
use LogicException;

final readonly class Catalog
{
    public const MAX_PAGE = 1000;

    public const PAGE_SIZE = 25;

    private const READ = ['reservations.view', 'operations.view', 'sales.view', 'finance.view', 'configuration.manage'];

    private const WRITE = ['configuration.manage'];

    public function __construct(private OperatorCatalogAccess $access, private CatalogStore $store) {}

    public function list(CatalogResource $resource, array $filters, int $page): array
    {
        $actor = $this->access->authorizeAny(self::READ);
        $today = new DateTimeImmutable('today', new DateTimeZone('America/Santo_Domingo'));

        return $this->store->list($resource, $actor->operatorId, $filters, $page, $today->format('Y-m-d'));
    }

    public function find(CatalogResource $resource, string $id): array
    {
        $actor = $this->access->authorizeAny(self::READ);

        return $this->store->find($resource, $actor->operatorId, $id) ?? throw new CatalogNotFound;
    }

    public function history(CatalogResource $resource, string $id, int $page): array
    {
        $actor = $this->access->authorizeAny(self::READ);
        if ($this->store->find($resource, $actor->operatorId, $id) === null) {
            throw new CatalogNotFound;
        }

        return $this->store->history($resource, $actor->operatorId, $id, $page);
    }

    public function apply(CatalogCommand $command): array
    {
        $actor = $this->access->authorizeAny(self::WRITE);

        return $this->store->atomic($actor->operatorId, function () use ($actor, $command): array {
            // A queued command needs current authority after obtaining the operator lock.
            $current = $this->access->authorizeAny(self::WRITE);
            if ($actor != $current) {
                throw new AccessDenied;
            }
            $operator = $current->operatorId;
            $previous = $this->store->previous($operator, $command->operationId);
            if ($previous !== null) {
                if ($previous['actor_user_id'] !== $current->userId || $previous['actor_membership_id'] !== $current->membershipId ||
                    ! hash_equals($previous['fingerprint'], $command->fingerprint())) {
                    throw new CatalogConflict;
                }

                return $previous['after'];
            }

            $before = $this->store->find($command->resource, $operator, $command->id);
            if ($command->expectedRevision > 0 && $before === null) {
                throw new CatalogNotFound;
            }
            if (($before['revision'] ?? 0) !== $command->expectedRevision) {
                throw new CatalogConflict;
            }
            $last = $before['zone_assignment'] ?? null;
            if ($command->resource === CatalogResource::Place) {
                PlaceType::from($command->details['type'])->requireCompatible($command->details['iata_code'],
                    $last !== null || $command->assignment !== null);
            }
            $duplicate = $this->store->duplicate($command->resource, $operator, $command->id, $command->details);
            if ($duplicate !== null) {
                throw new CatalogConflict($duplicate);
            }
            $closePrevious = false;
            if ($command->assignment !== null) {
                $zone = $this->store->find(CatalogResource::Zone, $operator, $command->assignment->zoneId);
                if ($zone === null || ! $zone['active']) {
                    throw new CatalogConflict;
                }
                $closePrevious = $last !== null && $command->assignment->closes(ZoneAssignment::fromArray($last));
            }
            $this->store->save($command->resource, $operator, $command->id, $command->expectedRevision, $command->details);
            if ($command->assignment !== null) {
                $this->store->assign($operator, $command->id, $command->assignment, $closePrevious);
            }
            $after = $this->store->find($command->resource, $operator, $command->id)
                ?? throw new LogicException('Saved catalog record missing from transaction.');
            $this->store->audit($current, $command, $before, $after, new DateTimeImmutable);

            return $after;
        });
    }
}
