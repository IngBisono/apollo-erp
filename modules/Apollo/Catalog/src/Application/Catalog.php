<?php

declare(strict_types=1);

namespace Apollo\Catalog\Application;

use Apollo\Catalog\Domain\CatalogConflict;
use Apollo\Catalog\Domain\CatalogResource;
use Apollo\Catalog\Domain\PlaceType;
use Apollo\Catalog\Domain\ZoneAssignment;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\OperatorAccess;
use DateTimeImmutable;
use DateTimeZone;
use LogicException;

final readonly class Catalog
{
    public const MAX_PAGE = 1000;

    public const PAGE_SIZE = 25;

    private const READ = ['reservations.view', 'operations.view', 'sales.view', 'finance.view', 'configuration.manage'];

    private const WRITE = ['configuration.manage'];

    public function __construct(private OperatorAccess $access, private CatalogStore $store) {}

    public function list(CatalogResource $resource, array $filters, int $page): array
    {
        $actor = $this->access->authorizeAny(self::READ);
        $today = self::businessDate(new DateTimeImmutable);
        $result = $this->store->list($resource, $actor->operatorId, $filters, $page, $today);
        $result['data'] = array_map(fn (array $record): array => self::visible($record, $today), $result['data']);

        return $result;
    }

    public function find(CatalogResource $resource, string $id): array
    {
        $actor = $this->access->authorizeAny(self::READ);

        return self::visible($this->store->find($resource, $actor->operatorId, $id) ?? throw new CatalogNotFound,
            self::businessDate(new DateTimeImmutable));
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

                return self::visible($previous['after'], self::businessDate(new DateTimeImmutable($previous['occurred_at'])));
            }

            $before = $this->store->find($command->resource, $operator, $command->id);
            if ($command->expectedRevision > 0 && $before === null) {
                throw new CatalogNotFound;
            }
            if (($before['revision'] ?? 0) !== $command->expectedRevision) {
                throw new CatalogConflict;
            }
            $assignments = $before['zone_assignments'] ?? [];
            $last = $assignments[array_key_last($assignments)] ?? null;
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
            $now = new DateTimeImmutable;
            $this->store->audit($current, $command, $before, $after, $now);

            return self::visible($after, self::businessDate($now));
        });
    }

    private static function businessDate(DateTimeImmutable $instant): string
    {
        return $instant->setTimezone(new DateTimeZone('America/Santo_Domingo'))->format('Y-m-d');
    }

    private static function visible(array $record, string $today): array
    {
        if (isset($record['zone_assignments'])) {
            $record['zone_assignments'] = array_values(array_filter($record['zone_assignments'],
                fn (array $assignment): bool => $assignment['ends_on'] === null || $assignment['ends_on'] > $today));
        }

        return $record;
    }
}
