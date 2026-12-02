<?php

declare(strict_types=1);

use Apollo\Identity\Application\IdentityAccess;
use Apollo\Identity\Application\MembershipQueries;
use Apollo\Identity\Application\MembershipQueryStore;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\Authorization;
use Apollo\Identity\Domain\WorkProfile;

$queryStore = new class implements MembershipQueryStore
{
    public array $calls = [];

    public bool $found = true;

    public function directory(string $operatorId, ?string $branchId, int $page, bool $technical = false): array
    {
        $this->calls[] = [$operatorId, $branchId, $page];

        return ['data' => [], 'page' => $page, 'has_more' => false];
    }

    public function history(string $operatorId, ?string $branchId, string $membershipId, int $page, bool $technical = false): ?array
    {
        $this->calls[] = [$operatorId, $branchId, $membershipId, $page];

        return $this->found ? ['data' => [], 'page' => $page, 'has_more' => false] : null;
    }
};
$directory->active = true;
$queryActor = member(WorkProfile::Administrator, ['startsAt' => new DateTimeImmutable('-1 hour'), 'branchId' => 'branch-a']);
$directory->memberships = [$queryActor];
$queries = new MembershipQueries(new IdentityAccess($directory, new Authorization), $queryStore);
check($queries->directory(10, 'operator-a', $queryActor->id, 2)['page'] === 2, 'Requested page preserved');
check($queryStore->calls === [['operator-a', 'branch-a', 2]], 'Store receives scope from actor, never from client filters');
$queries->history(10, 'operator-a', $queryActor->id, $targetId, 1);
check($queryStore->calls[1] === ['operator-a', 'branch-a', $targetId, 1], 'History uses the same scoped authority');
$queryStore->found = false;
fails(fn () => $queries->history(10, 'operator-a', $queryActor->id, $targetId, 1), AccessDenied::class);
$queryStore->found = true;
$calls = count($queryStore->calls);
foreach ([0, -1, MembershipQueries::MAX_PAGE + 1] as $page) {
    fails(fn () => $queries->directory(10, 'operator-a', $queryActor->id, $page), InvalidArgumentException::class);
    fails(fn () => $queries->history(10, 'operator-a', $queryActor->id, $targetId, $page), InvalidArgumentException::class);
}
foreach ([WorkProfile::Reservations, WorkProfile::Operations, WorkProfile::Sales, WorkProfile::Finance] as $profile) {
    $directory->memberships = [member($profile, ['startsAt' => new DateTimeImmutable('-1 hour')])];
    fails(fn () => $queries->directory(10, 'operator-a', $queryActor->id, 1), AccessDenied::class);
    fails(fn () => $queries->history(10, 'operator-a', $queryActor->id, $targetId, 1), AccessDenied::class);
}
foreach ([['active' => false], ['endsAt' => new DateTimeImmutable('-1 minute')], ['packageVersion' => 99]] as $overrides) {
    $directory->memberships = [member(WorkProfile::Administrator, ['startsAt' => new DateTimeImmutable('-1 hour'), ...$overrides])];
    fails(fn () => $queries->directory(10, 'operator-a', $queryActor->id, 1), AccessDenied::class);
}
$directory->memberships = [$queryActor];
fails(fn () => $queries->directory(11, 'operator-a', $queryActor->id, 1), AccessDenied::class);
fails(fn () => $queries->directory(10, 'operator-b', $queryActor->id, 1), AccessDenied::class);
$directory->active = false;
fails(fn () => $queries->directory(10, 'operator-a', $queryActor->id, 1), AccessDenied::class);
check(count($queryStore->calls) === $calls, 'Unauthorized requests never enumerate storage');

echo "Apollo membership queries unit verified\n";
