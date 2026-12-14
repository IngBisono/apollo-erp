<?php

declare(strict_types=1);

use Apollo\Identity\Application\MfaRecoveryRevocation;
use Apollo\Identity\Application\OwnerMfaRecovery;
use Apollo\Identity\Application\OwnerMfaRecoveryAuthority;
use Apollo\Identity\Application\OwnerMfaRecoveryStore;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\Capability;
use Apollo\Identity\Domain\Membership;
use Apollo\Identity\Domain\MembershipConflict;
use Apollo\Identity\Domain\MfaRecoveryAuthorization;
use Apollo\Identity\Domain\MfaRecoveryGrant;
use Apollo\Identity\Domain\MfaRecoveryState;
use Apollo\Identity\Domain\OwnerMfaRecoveryActor;
use Apollo\Identity\Domain\WorkProfile;

require_once __DIR__.'/support.php';

// These doubles prove application rules, never an OS owner, ACL or SQL lock.
final class OwnerRecoveryTestStore implements MfaRecoveryRevocation, OwnerMfaRecoveryStore
{
    public array $users = [11 => ['active' => true, 'password' => 'synthetic-hash',
        'factor'                           => 'synthetic-factor', 'codes' => ['synthetic-code'], 'sessions' => ['synthetic-session']]];

    public array $memberships = [];

    public array $states = [];

    public array $grants = [];

    public array $receipts = [];

    public int $revocations = 0;

    public bool $locked = false;

    public ?Closure $onLock = null;

    public ?string $failure = null;

    public function snapshot(): string
    {
        return serialize([$this->users, $this->memberships, $this->states, $this->grants, $this->receipts, $this->revocations]);
    }

    public function atomic(string $operatorId, int $targetUserId, callable $operation): array
    {
        check(! $this->locked, 'No nested fake transaction');
        $before = $this->snapshot();
        $this->locked = true;
        try {
            if ($this->onLock !== null) {
                ($this->onLock)();
            }

            return $operation();
        } catch (Throwable $error) {
            [$this->users, $this->memberships, $this->states, $this->grants, $this->receipts, $this->revocations] = unserialize($before);
            throw $error;
        } finally {
            $this->locked = false;
        }
    }

    public function exclusiveUser(int $userId, string $operatorId, DateTimeImmutable $now): bool
    {
        check($this->locked, 'Eligibility belongs inside transaction');
        if (! ($this->users[$userId]['active'] ?? false)) {
            return false;
        }
        $current = false;
        foreach ($this->memberships as $membership) {
            if ($membership->userId !== $userId) {
                continue;
            }
            if ($membership->operatorId !== $operatorId) {
                return false;
            }
            $current = $current || $membership->isCurrent($now);
        }

        return $current;
    }

    public function soleAdministrator(int $userId, string $operatorId, DateTimeImmutable $now): bool
    {
        check($this->locked, 'Administrator set belongs inside transaction');
        $administrators = [];
        foreach ($this->memberships as $membership) {
            if ($membership->operatorId === $operatorId && $membership->profile === WorkProfile::Administrator &&
                $membership->branchId === null && $membership->isCurrent($now) &&
                ($this->users[$membership->userId]['active'] ?? false) &&
                in_array(Capability::MembersManage, $membership->capabilities(), true)) {
                $administrators[$membership->userId] = true;
            }
        }

        return array_keys($administrators) === [$userId];
    }

    public function state(int $userId): MfaRecoveryState
    {
        return $this->states[$userId] ?? new MfaRecoveryState($userId);
    }

    public function saveState(MfaRecoveryState $state, int $expectedRevision): void
    {
        check($this->locked, 'State belongs inside transaction');
        if ($this->state($state->userId)->revision !== $expectedRevision || $this->failure === 'state') {
            throw new MembershipConflict;
        }
        $this->states[$state->userId] = $state;
    }

    public function previous(string $operationId, string $operatorId): ?array
    {
        check($this->locked, 'Receipt belongs inside transaction');
        $row = $this->receipts[$operationId] ?? null;
        if ($row === null) {
            return null;
        }
        if ($row['operator_id'] !== $operatorId || $row['actor_kind'] !== 'local_owner') {
            throw new MembershipConflict;
        }

        return array_intersect_key($row, array_flip(['fingerprint', 'user_id', 'revision']));
    }

    public function grant(int $userId, string $operatorId, int $revision): ?MfaRecoveryGrant
    {
        $grant = $this->grants[$userId.':'.$revision] ?? null;

        return $grant?->operatorId === $operatorId ? $grant : null;
    }

    public function saveGrant(MfaRecoveryGrant $grant, MfaRecoveryAuthorization $authorization,
        OwnerMfaRecoveryActor $actor): void
    {
        check($this->locked, 'Grant and actor belong inside transaction');
        $this->grants[$grant->targetUserId.':'.$grant->revision] = $grant;
        $this->receipts[$authorization->operationId] = ['actor_kind' => 'local_owner',
            'actor'                                                  => $actor, 'fingerprint' => $actor->fingerprint($authorization),
            'operator_id'                                            => $actor->operatorId, 'user_id' => $grant->targetUserId, 'revision' => $grant->revision,
            'reason'                                                 => $authorization->reason, 'evidence_reference' => $authorization->evidenceReference];
        if ($this->failure === 'audit') {
            throw new RuntimeException('Synthetic audit rejection');
        }
    }

    public function revoke(int $targetUserId): void
    {
        check($this->locked, 'Revocation belongs inside transaction');
        $this->users[$targetUserId]['factor'] = null;
        $this->users[$targetUserId]['codes'] = [];
        $this->users[$targetUserId]['sessions'] = [];
        $this->revocations++;
    }
}

final class OwnerRecoveryTestAuthority implements OwnerMfaRecoveryAuthority
{
    public bool $allowed = true;

    public array $checks = [];

    public function __construct(public OwnerMfaRecoveryActor $actor, private OwnerRecoveryTestStore $store) {}

    public function current(): OwnerMfaRecoveryActor
    {
        $this->checks[] = $this->store->locked;
        if (! $this->allowed) {
            throw new AccessDenied;
        }

        return clone $this->actor;
    }
}

function ownerActor(array $change = []): OwnerMfaRecoveryActor
{
    return new OwnerMfaRecoveryActor(...array_replace(['operatorId' => 'operator-a',
        'installationId'                                            => '11111111-1111-4111-8111-111111111111',
        'principalId'                                               => 'windows:S-1-5-21-1-2-3-1001', 'ownerReference' => 'SYNTHETIC-OWNER'], $change));
}
function ownerCommand(array $change = []): MfaRecoveryAuthorization
{
    return new MfaRecoveryAuthorization(...array_replace(['operationId' => '22222222-2222-4222-8222-222222222222',
        'targetUserId'                                                  => 11, 'expectedRevision' => 0,
        'reason'                                                        => 'Verificación personal sintética', 'evidenceReference' => 'SYNTHETIC-EVIDENCE'], $change));
}
function ownerMembership(array $change = []): Membership
{
    return new Membership(...array_replace(['id' => 'synthetic-admin', 'userId' => 11, 'operatorId' => 'operator-a',
        'profile'                                => WorkProfile::Administrator, 'packageVersion' => 1, 'active' => true,
        'startsAt'                               => new DateTimeImmutable('-1 day'), 'endsAt' => null, 'branchId' => null], $change));
}
function ownerCase(): array
{
    $store = new OwnerRecoveryTestStore;
    $store->memberships = [ownerMembership()];
    $authority = new OwnerRecoveryTestAuthority(ownerActor(), $store);

    return [new OwnerMfaRecovery($authority, $store, $store), $store, $authority];
}

foreach ([['operatorId' => 'Bad operator'], ['operatorId'                                                            => ''], ['installationId' => 'invalid'],
    ['installationId'                                     => 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA'], ['principalId' => 'owner'],
    ['principalId'                                        => 'unix:-1'], ['principalId'                              => 'unix:01'], ['principalId' => 'unix:4294967296'],
    ['principalId'                                        => 'windows:owner'], ['principalId'                        => 'windows:S-1-5-4294967296'],
    ['principalId'                                        => 'windows:S-1-281474976710656-1'], ['principalId'        => 'windows:S-1-5-01'],
    ['principalId'                                        => "unix:1\n"], ['ownerReference'                          => ''], ['ownerReference' => ' padded'],
    ['ownerReference'                                     => str_repeat('x', 201)], ['ownerReference'                => "record\0private"],
    ['ownerReference'                                     => str_repeat('é', 101)], ['ownerReference'                => "record\x7f"],
    ['ownerReference'                                     => "record\nforged"]] as $invalid) {
    fails(fn () => ownerActor($invalid), InvalidArgumentException::class);
}
foreach (['unix:0', 'unix:1001', 'unix:4294967295', 'windows:S-1-5-21-1-2-3-1001',
    'windows:S-1-281474976710655-4294967295'] as $principal) {
    check(ownerActor(['principalId' => $principal])->principalId === $principal, 'Canonical principal metadata');
}
foreach (['reason' => '', 'evidenceReference' => "forged\nrecord"] as $field => $value) {
    fails(fn () => ownerCommand([$field => $value]), InvalidArgumentException::class);
}

[$case, $store, $authority] = ownerCase();
$command = ownerCommand();
$beforeUsers = $store->users;
$beforeMemberships = $store->memberships;
$beforeTime = new DateTimeImmutable;
$receipt = $case->authorize($command);
check(array_keys($receipt) === ['user_id', 'revision', 'expires_at', 'authorization_token', 'replayed'], 'Existing receipt contract');
check($receipt['user_id'] === 11 && $receipt['revision'] === 1 && ! $receipt['replayed'], 'First owner authorization');
check(preg_match('/^[a-f0-9]{64}$/D', $receipt['authorization_token']) === 1, 'Unpredictable personal grant shape');
check($authority->checks === [false, true], 'Authority revalidated inside transaction');
$grant = $store->grant(11, 'operator-a', 1);
check($grant instanceof MfaRecoveryGrant && $grant->issuedAt >= $beforeTime, 'Canonical current instant');
check($grant->expiresAt->getTimestamp() - $grant->issuedAt->getTimestamp() === 600, 'Canonical grant TTL');
check(new DateTimeImmutable($receipt['expires_at']) == $grant->expiresAt, 'Receipt reflects exact committed expiry');
$grant->requireUsable($receipt['authorization_token'], 11, 'operator-a', 1, $grant->issuedAt);
check($store->state(11)->pending && $store->state(11)->revision === 1 && $store->revocations === 1, 'Pending epoch and revocation');
check($store->users[11]['password'] === $beforeUsers[11]['password'] && $store->memberships === $beforeMemberships, 'Password and permissions intact');
check($store->users[11]['factor'] === null && $store->users[11]['codes'] === [] && $store->users[11]['sessions'] === [], 'Factors and sessions retired');
check($store->receipts[$command->operationId]['actor'] === $authority->actor ||
    $store->receipts[$command->operationId]['actor'] == $authority->actor, 'Owner recorded as owner, not beneficiary');
check(! str_contains($store->snapshot(), $receipt['authorization_token']), 'Persistence has no plaintext grant');
$snapshot = $store->snapshot();
$store->users[11]['active'] = false;
$changedSnapshot = $store->snapshot();
$replay = $case->authorize($command);
check($replay === [...$receipt, 'authorization_token' => null, 'replayed' => true], 'Historical replay contains no secret');
check($store->snapshot() === $changedSnapshot, 'Replay neither revokes again nor changes historical state');
$store->users[11]['active'] = true;
check($store->snapshot() === $snapshot, 'Test restored target without losing the original receipt');
$store->memberships[] = ownerMembership(['id' => 'historical-foreign', 'operatorId' => 'operator-b', 'active' => false]);
$foreignSnapshot = $store->snapshot();
check($case->authorize($command) === $replay && $store->snapshot() === $foreignSnapshot, 'Receipt reconciliation does not require renewed eligibility or modify a shared target');
array_pop($store->memberships);
$store->grants['11:1'] = $grant->consume($receipt['authorization_token'], 11, 'operator-a', 1, $grant->issuedAt);
$consumedSnapshot = $store->snapshot();
check($case->authorize($command) === $replay && $store->snapshot() === $consumedSnapshot, 'Consumed grant replay remains metadata-only');
$store->grants['11:1'] = $grant;

foreach ([['reason' => 'Different intent'], ['evidenceReference' => 'DIFFERENT'], ['expectedRevision' => 1], ['targetUserId' => 12]] as $change) {
    fails(fn () => $case->authorize(ownerCommand($change)), MembershipConflict::class);
    check($store->snapshot() === $snapshot, 'Changed replay leaves all data intact');
}
foreach ([['principalId' => 'unix:1002'], ['ownerReference'                                                           => 'OTHER-OWNER'],
    ['installationId'                                       => '33333333-3333-4333-8333-333333333333'], ['operatorId' => 'operator-b']] as $change) {
    $authority->actor = ownerActor($change);
    fails(fn () => $case->authorize($command), MembershipConflict::class);
    check($store->snapshot() === $snapshot, 'Other authority cannot reconcile this receipt');
}
$authority->actor = ownerActor();
$authority->allowed = false;
fails(fn () => $case->authorize($command), AccessDenied::class);
check($store->snapshot() === $snapshot, 'Replay requires current host authority');
$authority->allowed = true;
$store->receipts[$command->operationId]['actor_kind'] = 'http_administrator';
fails(fn () => $case->authorize($command), MembershipConflict::class);
$store->receipts[$command->operationId]['actor_kind'] = 'local_owner';
unset($store->grants['11:1']);
fails(fn () => $case->authorize($command), MembershipConflict::class);
$store->grants['11:1'] = $grant;

foreach (['missing-account', 'no-membership', 'inactive', 'foreign-active', 'foreign-inactive', 'branch', 'profile', 'package', 'membership-inactive',
    'not-started', 'expired', 'second-admin-lost-mfa', 'second-admin-pending'] as $denial) {
    [$deniedCase, $deniedStore] = ownerCase();
    if ($denial === 'missing-account') {
        unset($deniedStore->users[11]);
    } elseif ($denial === 'no-membership') {
        $deniedStore->memberships = [];
    } elseif ($denial === 'inactive') {
        $deniedStore->users[11]['active'] = false;
    } elseif (str_starts_with($denial, 'foreign-')) {
        $deniedStore->memberships[] = ownerMembership(['id' => 'foreign', 'operatorId' => 'operator-b', 'active' => $denial === 'foreign-active']);
    } elseif (str_starts_with($denial, 'second-admin-')) {
        $deniedStore->users[12] = [...$deniedStore->users[11], 'factor' => null, 'codes' => []];
        $deniedStore->memberships[] = ownerMembership(['id' => 'second', 'userId' => 12]);
        if ($denial === 'second-admin-pending') {
            $deniedStore->states[12] = new MfaRecoveryState(12, 1, true);
        }
    } else {
        $change = match ($denial) {
            'branch'      => ['branchId' => 'branch-a'], 'profile' => ['profile' => WorkProfile::Finance],
            'package'     => ['packageVersion' => 2], 'membership-inactive' => ['active' => false],
            'not-started' => ['startsAt' => new DateTimeImmutable('+1 day')],
            'expired'     => ['endsAt' => new DateTimeImmutable('-1 hour')],
        };
        $deniedStore->memberships = [ownerMembership($change)];
    }
    $before = $deniedStore->snapshot();
    fails(fn () => $deniedCase->authorize($command), AccessDenied::class);
    check($deniedStore->snapshot() === $before, 'Eligibility denial leaves credentials, state and audit intact');
}
[$duplicateCase, $duplicateStore] = ownerCase();
$duplicateStore->memberships[] = ownerMembership(['id' => 'same-user-second-membership']);
check($duplicateCase->authorize($command)['revision'] === 1, 'Uniqueness counts users rather than membership rows');

foreach (['principal', 'installation', 'operator', 'reference', 'denied'] as $change) {
    [$changingCase, $changingStore, $changingAuthority] = ownerCase();
    $changingStore->onLock = function () use ($changingAuthority, $change): void {
        if ($change === 'denied') {
            $changingAuthority->allowed = false;
        } else {
            $changingAuthority->actor = ownerActor(match ($change) {
                'principal'    => ['principalId' => 'unix:1002'],
                'installation' => ['installationId' => '55555555-5555-4555-8555-555555555555'],
                'operator'     => ['operatorId' => 'operator-b'],
                'reference'    => ['ownerReference' => 'CHANGED-OWNER'],
            });
        }
    };
    $before = $changingStore->snapshot();
    fails(fn () => $changingCase->authorize($command), AccessDenied::class);
    check($changingStore->snapshot() === $before, 'Authority change at lock acquisition cannot issue a grant');
}
foreach ([1, 2147483646, 2147483647] as $revision) {
    [$staleCase, $staleStore] = ownerCase();
    $staleStore->states[11] = new MfaRecoveryState(11, $revision, true);
    $before = $staleStore->snapshot();
    fails(fn () => $staleCase->authorize(ownerCommand(['expectedRevision' => $revision === 1 ? 0 : 2147483646])), MembershipConflict::class);
    check($staleStore->snapshot() === $before, 'Exhausted or stale epochs are immutable');
}

[$numericCase, $numericStore, $numericAuthority] = ownerCase();
$numericAuthority->actor = ownerActor(['ownerReference' => '1']);
$numericStore->onLock = function () use ($numericAuthority): void {
    $numericAuthority->actor = ownerActor(['ownerReference' => '01']);
};
$numericBefore = $numericStore->snapshot();
fails(fn () => $numericCase->authorize($command), AccessDenied::class);
check($numericStore->snapshot() === $numericBefore, 'Numeric-looking references must not pass PHP loose object equality');

foreach (['state', 'audit'] as $failure) {
    [$rollbackCase, $rollbackStore] = ownerCase();
    $rollbackStore->failure = $failure;
    $before = $rollbackStore->snapshot();
    fails(fn () => $rollbackCase->authorize($command), $failure === 'state' ? MembershipConflict::class : RuntimeException::class);
    check($rollbackStore->snapshot() === $before, 'Failed state or audit rolls back revocation and grant');
}
$renewed = $case->authorize(ownerCommand(['operationId' => '44444444-4444-4444-8444-444444444444', 'expectedRevision' => 1]));
check($renewed['revision'] === 2 && $renewed['authorization_token'] !== $receipt['authorization_token'], 'Renewal advances epoch with a distinct grant');
fails(fn () => $grant->requireUsable($receipt['authorization_token'], 11, 'operator-a', 2, new DateTimeImmutable), AccessDenied::class);
check($case->authorize($command)['authorization_token'] === null && $store->state(11)->revision === 2, 'Historical replay cannot restore an older epoch');
check($store->state(11)->finish()->revision === 3, 'Reserved epoch permits successful completion');

echo "Apollo owner MFA recovery domain verified\n";
