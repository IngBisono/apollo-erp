<?php

declare(strict_types=1);

use Apollo\Catalog\Application\Catalog;
use Apollo\Catalog\Application\CatalogCommand;
use Apollo\Catalog\Application\CatalogNotFound;
use Apollo\Catalog\Application\CatalogStore;
use Apollo\Catalog\Domain\CatalogConflict;
use Apollo\Catalog\Domain\CatalogResource;
use Apollo\Catalog\Domain\PlaceType;
use Apollo\Catalog\Domain\ZoneAssignment;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorCatalogAccess;

require dirname(__DIR__).'/identity/support.php';
$loader->addPsr4('Apollo\\Catalog\\', $root.'/modules/Apollo/Catalog/src');

foreach ([PlaceType::Airport, PlaceType::Seaport] as $type) {
    fails(fn () => $type->requireCompatible(null, true), InvalidArgumentException::class);
}
PlaceType::Airport->requireCompatible('ZZZ', false);
PlaceType::Lodging->requireCompatible(null, true);
fails(fn () => PlaceType::Lodging->requireCompatible('ZZZ', false), InvalidArgumentException::class);
fails(fn () => PlaceType::Airport->requireCompatible('ZZ0', false), InvalidArgumentException::class);

$first = new ZoneAssignment('zone-a', '2024-02-29', null);
$second = new ZoneAssignment('zone-b', '2024-03-01', '2024-04-01');
check($second->closes($first), 'A later interval closes an open interval');
check(! (new ZoneAssignment('zone-a', '2024-04-01', null))->closes($second), 'A shared boundary does not overlap');
fails(fn () => $first->closes($second), CatalogConflict::class);
fails(fn () => new ZoneAssignment('zone-a', '2025-02-29', null), InvalidArgumentException::class);
fails(fn () => new ZoneAssignment('zone-a', '2025-05-05', '2025-05-05'), InvalidArgumentException::class);
fails(fn () => new ZoneAssignment('zone-a', '0000-01-01', null), InvalidArgumentException::class);

$access = new class implements OperatorCatalogAccess
{
    public array $capabilities = ['sales.view'];

    public function authorizeAny(array $capabilities): AuthorizedActor
    {
        if (array_intersect($this->capabilities, $capabilities) === []) {
            throw new AccessDenied;
        }

        return new AuthorizedActor(7, 'membership-a', 'operator-a', 'branch-a');
    }
};
$store = new class implements CatalogStore
{
    public array $records = [];

    public array $audit = [];

    public function atomic(string $operatorId, callable $operation): array
    {
        return $operation();
    }

    public function find(CatalogResource $resource, string $operatorId, string $id): ?array
    {
        return $this->records[$operatorId][$resource->value][$id] ?? null;
    }

    public function list(CatalogResource $resource, string $operatorId, array $filters, int $page, string $today): array
    {
        return array_values($this->records[$operatorId][$resource->value] ?? []);
    }

    public function history(CatalogResource $resource, string $operatorId, string $id, int $page): array
    {
        return $this->audit[$operatorId] ?? [];
    }

    public function previous(string $operatorId, string $operationId): ?array
    {
        return $this->audit[$operatorId][$operationId] ?? null;
    }

    public function duplicate(CatalogResource $resource, string $operatorId, string $id, array $details): ?string
    {
        return null;
    }

    public function save(CatalogResource $resource, string $operatorId, string $id, int $revision, array $details): void
    {
        $this->records[$operatorId][$resource->value][$id] = ['id' => $id, 'revision' => $revision + 1, ...$details];
    }

    public function assign(string $operatorId, string $id, ZoneAssignment $assignment, bool $closePrevious): void
    {
        $this->records[$operatorId]['places'][$id]['zone_assignment'] = $assignment->snapshot();
    }

    public function audit(AuthorizedActor $actor, CatalogCommand $command, ?array $before, array $after, DateTimeImmutable $now): void
    {
        $this->audit[$actor->operatorId][$command->operationId] = ['actor_user_id' => $actor->userId,
            'actor_membership_id'                                                  => $actor->membershipId, 'fingerprint' => $command->fingerprint(),
            'before'                                                               => $before, 'after' => $after];
    }
};
$catalog = new Catalog($access, $store);
$details = ['name' => 'Zona A', 'code' => 'ZONE-A', 'active' => true];
$create = new CatalogCommand(CatalogResource::Zone, 'zone-a', 'zone-a', 0, $details);
check($catalog->list(CatalogResource::Zone, [], 1) === [], 'Branch-scoped Sales can read the operator catalog');
fails(fn () => $catalog->apply($create), AccessDenied::class);
$access->capabilities = ['configuration.manage'];
$saved = $catalog->apply($create);
check($saved['revision'] === 1, 'Creation sets revision 1');
$deactivate = new CatalogCommand(CatalogResource::Zone, 'zone-a', 'deactivate-a', 1, array_replace($details, ['active' => false]));
check($catalog->apply($deactivate)['active'] === false, 'Deactivation is a new revision');
check($catalog->apply($create) === $saved, 'Replay returns original snapshot after deactivation');
check(count($catalog->history(CatalogResource::Zone, 'zone-a', 1)) === 2, 'Replay cannot add a history entry');
fails(fn () => $catalog->apply(new CatalogCommand(CatalogResource::Zone, 'zone-a', 'stale', 1, $details)), CatalogConflict::class);
fails(fn () => $catalog->apply(new CatalogCommand(CatalogResource::Zone, 'zone-a', 'deactivate-a', 1, $details)), CatalogConflict::class);
$store->records['operator-b']['zones']['foreign'] = ['id' => 'foreign'];
fails(fn () => $catalog->find(CatalogResource::Zone, 'foreign'), CatalogNotFound::class);
echo "Apollo catalog domain and application verified\n";
