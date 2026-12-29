<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\AuthorizedActor;

/** What deposits and cash closings share when somebody reads them: the limit of the branch and the names of the people. */
final readonly class TreasuryRecords
{
    public function __construct(private FinanceOperations $operations, private ActorNames $actors) {}

    /** @param ?string $branchId The one that was asked for, if any. */
    public function reader(?string $branchId = null): AuthorizedActor
    {
        $actor = $this->operations->reader();
        self::requireBranch($actor, $branchId ?? $actor->branchId);

        return $actor;
    }

    public static function requireBranch(AuthorizedActor $actor, ?string $branchId): void
    {
        if ($actor->branchId !== null && $actor->branchId !== $branchId) {
            throw new AccessDenied;
        }
    }

    /**
     * @param  list<array<string, mixed>>  $records
     * @param  string  $person  Who made it: `registered_by` reads `registered_by_user_id` and adds `registered_by_name`.
     * @param  list<string>  $requests  Fields with a request to a second person.
     * @return list<array<string, mixed>>
     */
    public function named(array $records, string $person, array $requests): array
    {
        $asked = array_merge(...array_map(static fn (string $field): array => array_filter(array_column($records, $field)), $requests));
        $names = $this->actors->lookup(array_values(array_unique(array_filter([...array_column($records, $person.'_user_id'),
            ...array_column($asked, 'requested_by_user_id'), ...array_column($asked, 'decided_by_user_id')]))));
        $named = static fn (?array $request): ?array => $request === null ? null : [...$request, 'requested_by_name' => $names[$request['requested_by_user_id']] ?? null,
            'decided_by_name'                                                                                        => $names[$request['decided_by_user_id']] ?? null];

        return array_map(static fn (array $record): array => [...$record, $person.'_name' => $names[$record[$person.'_user_id']] ?? null,
            ...array_map($named, array_intersect_key($record, array_flip($requests)))], $records);
    }
}
