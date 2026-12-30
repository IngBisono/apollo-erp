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
use Apollo\Catalog\Interfaces\CatalogController;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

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
check(! (new ZoneAssignment('zone-c', '2024-03-01', null))->closes($second), 'A same-day correction replaces the last interval');
check(! (new ZoneAssignment('zone-a', '2024-04-01', null))->closes($second), 'A shared boundary does not overlap');
fails(fn () => $first->closes($second), CatalogConflict::class);
fails(fn () => new ZoneAssignment('zone-a', '2025-02-29', null), InvalidArgumentException::class);
fails(fn () => new ZoneAssignment('zone-a', '2025-05-05', '2025-05-05'), InvalidArgumentException::class);
fails(fn () => new ZoneAssignment('zone-a', '0000-01-01', null), InvalidArgumentException::class);

$access = new class implements OperatorAccess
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
        return ['data' => array_values($this->records[$operatorId][$resource->value] ?? []), 'page' => $page, 'has_more' => false];
    }

    public function history(CatalogResource $resource, string $operatorId, string $id, int $page): array
    {
        return ['data' => array_map(fn (array $change): array => ['actor_user_id' => $change['actor_user_id']],
            array_values($this->audit[$operatorId] ?? [])), 'page' => $page, 'has_more' => false];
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
        $this->records[$operatorId]['places'][$id]['zone_assignments'] = [$assignment->snapshot()];
    }

    public function audit(AuthorizedActor $actor, CatalogCommand $command, ?array $before, array $after, DateTimeImmutable $now): void
    {
        $this->audit[$actor->operatorId][$command->operationId] = ['actor_user_id' => $actor->userId,
            'actor_membership_id'                                                  => $actor->membershipId, 'fingerprint' => $command->fingerprint(),
            'before'                                                               => $before, 'after' => $after, 'occurred_at' => $now->format('c')];
    }
};
$names = new class implements ActorNames
{
    public array $queried = [];

    public function lookup(array $userIds): array
    {
        $this->queried[] = $userIds;

        return [7 => 'Synthetic actor'];
    }
};
$catalog = new Catalog($access, $store, $names);
$details = ['name' => 'Zona A', 'code' => 'ZONE-A', 'active' => true];
$create = new CatalogCommand(CatalogResource::Zone, 'zone-a', 'zone-a', 0, $details);
check($catalog->list(CatalogResource::Zone, [], 1)['data'] === [], 'Branch-scoped Sales can read the operator catalog');
$store->records['operator-a']['places']['schedule'] = ['zone_assignments' => [
    ['zone_id' => 'expired', 'starts_on' => '2000-01-01', 'ends_on' => '2000-03-01'],
    ['zone_id' => 'current', 'starts_on' => '2000-03-01', 'ends_on' => '2999-01-01'],
    ['zone_id' => 'scheduled', 'starts_on' => '2999-01-01', 'ends_on' => null],
]];
check(array_column($catalog->find(CatalogResource::Place, 'schedule')['zone_assignments'], 'zone_id') === ['current', 'scheduled'],
    'Only current and future assignments appear in place projections');
fails(fn () => $catalog->apply($create), AccessDenied::class);
$access->capabilities = ['configuration.manage'];
$saved = $catalog->apply($create);
check($saved['revision'] === 1, 'Creation sets revision 1');
$deactivate = new CatalogCommand(CatalogResource::Zone, 'zone-a', 'deactivate-a', 1, array_replace($details, ['active' => false]));
check($catalog->apply($deactivate)['active'] === false, 'Deactivation is a new revision');
check($catalog->apply($create) === $saved, 'Replay returns original snapshot after deactivation');
$history = $catalog->history(CatalogResource::Zone, 'zone-a', 1)['data'];
check(count($history) === 2, 'Replay cannot add a history entry');
check($names->queried === [[7]] && array_column($history, 'actor_name') === ['Synthetic actor', 'Synthetic actor'], 'Names use one batched lookup');
$store->audit['operator-a']['deactivate-a']['actor_user_id'] = 999;
check($catalog->history(CatalogResource::Zone, 'zone-a', 1)['data'][1]['actor_name'] === null, 'Missing actor is null');
fails(fn () => $catalog->apply(new CatalogCommand(CatalogResource::Zone, 'zone-a', 'stale', 1, $details)), CatalogConflict::class);
fails(fn () => $catalog->apply(new CatalogCommand(CatalogResource::Zone, 'zone-a', 'deactivate-a', 1, $details)), CatalogConflict::class);
$store->records['operator-b']['zones']['foreign'] = ['id' => 'foreign'];
fails(fn () => $catalog->find(CatalogResource::Zone, 'foreign'), CatalogNotFound::class);

$app = require $root.'/apps/apollo/bootstrap.php';
$app->make(Kernel::class)->bootstrap();
$catalogController = $app->make(CatalogController::class);
$commandBody = new ReflectionMethod($catalogController, 'commandBody');
$placeRules = [
    'operation_id'              => ['required', 'string'],
    'expected_revision'         => ['required', 'integer:strict'],
    'name'                      => ['required', 'string', 'max:120'],
    'active'                    => ['required', 'boolean:strict'],
    'aliases'                   => ['sometimes', 'array', 'list'],
    'aliases.*'                 => ['required', 'string', 'max:80'],
    'zone_assignment'           => ['sometimes', 'array:zone_id,starts_on', 'required_array_keys:zone_id,starts_on'],
    'zone_assignment.zone_id'   => ['required_with:zone_assignment', 'string'],
    'zone_assignment.starts_on' => ['required_with:zone_assignment', 'date_format:Y-m-d'],
];
$catalogRequest = static fn (array $payload): Request => Request::create(
    '/api/apollo/v1/catalog/places', 'POST', [], [], [],
    ['CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json'],
    json_encode($payload, JSON_THROW_ON_ERROR),
);
$validPlace = ['operation_id' => '00000000-0000-4000-8000-000000000001', 'expected_revision' => 0, 'name' => 'Synthetic place', 'active' => true];
foreach ([
    [...$validPlace, 'name' => new stdClass],
    [...$validPlace, 'aliases' => [new stdClass]],
    [...$validPlace, 'zone_assignment' => ['zone_id' => new stdClass, 'starts_on' => '2026-01-01']],
] as $badPayload) {
    fails(fn () => $commandBody->invoke($catalogController, $catalogRequest($badPayload), $placeRules), ValidationException::class);
}
$parsedPlace = $commandBody->invoke($catalogController, $catalogRequest([
    ...$validPlace,
    'zone_assignment' => ['zone_id' => 'zone-a', 'starts_on' => '2026-01-01'],
]), $placeRules);
check(($parsedPlace['zone_assignment']['zone_id'] ?? null) === 'zone-a', 'Valid zone_assignment object remains accepted');

echo "Apollo catalog domain and application verified\n";
