<?php

declare(strict_types=1);

use Apollo\Identity\Application\IdentityAccess;
use Apollo\Identity\Application\SecurityEventQueries;
use Apollo\Identity\Application\SecurityEventQueryStore;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\Authorization;
use Apollo\Identity\Domain\WorkProfile;

$eventStore = new class implements SecurityEventQueryStore
{
    public array $calls = [];

    public function events(string $operatorId, int $page): array
    {
        $this->calls[] = [$operatorId, $page];

        return ['data' => [], 'page' => $page, 'has_more' => false];
    }
};
$directory->active = true;
$eventActor = member(WorkProfile::Administrator, ['startsAt' => new DateTimeImmutable('-1 hour')]);
$directory->memberships = [$eventActor];
$eventQueries = new SecurityEventQueries(new IdentityAccess($directory, new Authorization), $eventStore);
check($eventQueries->read(10, 'operator-a', $eventActor->id, 2)['page'] === 2, 'Security page preserved');
check($eventStore->calls === [['operator-a', 2]], 'Storage receives server-authorized operator only');
foreach ([0, -1, 1001] as $page) {
    fails(fn () => $eventQueries->read(10, 'operator-a', $eventActor->id, $page), InvalidArgumentException::class);
}
foreach ([WorkProfile::Reservations, WorkProfile::Operations, WorkProfile::Sales, WorkProfile::Finance] as $profile) {
    $directory->memberships = [member($profile, ['startsAt' => new DateTimeImmutable('-1 hour')])];
    fails(fn () => $eventQueries->read(10, 'operator-a', $eventActor->id, 1), AccessDenied::class);
}
foreach ([['branchId' => 'branch-a'], ['active' => false], ['endsAt' => new DateTimeImmutable('-1 minute')], ['packageVersion' => 99]] as $overrides) {
    $directory->memberships = [member(WorkProfile::Administrator, ['startsAt' => new DateTimeImmutable('-1 hour'), ...$overrides])];
    fails(fn () => $eventQueries->read(10, 'operator-a', $eventActor->id, 1), AccessDenied::class);
}
$directory->memberships = [$eventActor];
foreach ([[11, 'operator-a', $eventActor->id], [10, 'operator-b', $eventActor->id], [10, 'operator-a', 'unknown']] as $args) {
    fails(fn () => $eventQueries->read(...[...$args, 1]), AccessDenied::class);
}
$directory->active = false;
fails(fn () => $eventQueries->read(10, 'operator-a', $eventActor->id, 1), AccessDenied::class);
check($eventStore->calls === [['operator-a', 2]], 'Unauthorized/invalid requests never read security storage');

echo "Apollo security event queries unit verified\n";
