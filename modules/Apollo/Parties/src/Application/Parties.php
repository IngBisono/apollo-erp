<?php

declare(strict_types=1);

namespace Apollo\Parties\Application;

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Parties\Domain\Partner;
use Apollo\Parties\Domain\PartnerDetails;
use Apollo\Parties\Domain\PartyConflict;
use Apollo\Parties\Domain\PartyKind;
use Apollo\Parties\Domain\PartyProfile;
use InvalidArgumentException;

final readonly class Parties
{
    public const PAGE_SIZE = 25;

    public const MAX_PAGE = 1000;

    public function __construct(
        private OperatorAccess $access,
        private PartyStore $store,
        private PartnerDirectory $partners,
        private ActorNames $actorNames,
    ) {}

    public function list(PartyKind $kind, ?string $agencyId, array $filters, int $page): array
    {
        $actor = $this->access->authorizeAny($kind->readCapabilities());
        $agency = $this->agency($actor->operatorId, $agencyId);
        $available = $this->agencyAvailable($agency);
        $rows = $this->store->list($actor->operatorId, $kind, $agency, $available, $filters, $page);
        $visible = array_slice($rows, 0, self::PAGE_SIZE);
        $partners = $this->partners->many(array_map(fn (PartyProfile $row): int => $row->partnerId, $visible));

        return ['data' => array_map(fn (PartyProfile $row): array => $this->project($row, $partners[$row->partnerId] ?? null, $agency, $available), $visible),
            'page'     => $page, 'has_more' => $page < self::MAX_PAGE && count($rows) > self::PAGE_SIZE];
    }

    public function find(PartyKind $kind, ?string $agencyId, string $id): array
    {
        $actor = $this->access->authorizeAny($kind->readCapabilities());
        $agency = $this->agency($actor->operatorId, $agencyId);
        $profile = $this->requireProfile($actor->operatorId, $kind, $agencyId, $id);

        return $this->project($profile, $this->partners->find($profile->partnerId), $agency, $this->agencyAvailable($agency));
    }

    public function history(PartyKind $kind, ?string $agencyId, string $id, int $page): array
    {
        $actor = $this->access->authorizeAny($kind->readCapabilities());
        $profile = $this->requireProfile($actor->operatorId, $kind, $agencyId, $id);

        $history = $this->store->history($actor->operatorId, $profile, $page);
        $ids = array_values(array_unique(array_column($history['data'], 'actor_user_id')));
        $names = $this->actorNames->lookup($ids);
        $history['data'] = array_map(fn (array $event): array => [...$event, 'actor_name' => $names[$event['actor_user_id']] ?? null], $history['data']);

        return $history;
    }

    public function apply(PartyCommand $command): array
    {
        $writeCapabilities = $command->expectedRevision === 0
            ? $command->kind->createCapabilities()
            : $command->kind->reviseCapabilities();
        $actor = $this->access->authorizeAny($writeCapabilities);

        return $this->store->atomic(function () use ($actor, $command, $writeCapabilities): array {
            $current = $this->access->authorizeAny($writeCapabilities);
            if ($current != $actor) {
                throw new AccessDenied;
            }
            $operator = $current->operatorId;
            $previous = $this->store->previous($operator, $command->operationId);
            if ($previous !== null) {
                if ($previous['actor_user_id'] !== $current->userId || $previous['actor_membership_id'] !== $current->membershipId ||
                    ! hash_equals($previous['fingerprint'], $command->fingerprint())) {
                    throw new PartyConflict;
                }

                return $previous['after'];
            }

            $agency = $this->agency($operator, $command->agencyId);
            $before = $this->store->find($operator, $command->kind, $command->agencyId, $command->id);
            if ($before === null && $command->expectedRevision !== 0) {
                throw new PartyNotFound;
            }
            if ($before !== null && $command->active !== $before->active) {
                $this->access->authorizeAny($command->kind->activationCapabilities());
            }
            if (($before->revision ?? 0) !== $command->expectedRevision ||
                (! $this->agencyAvailable($agency, lock: true) && ($before === null || $command->active || $command->details !== null))) {
                throw new PartyConflict;
            }

            [$partnerId, $changed] = $this->writePartner($current, $command, $before, $agency?->partnerId);
            $after = new PartyProfile($command->kind, $command->id, $partnerId, $command->agencyId, $command->active,
                $command->expectedRevision + 1, $command->referencePolicy, $command->services);
            $this->store->save($operator, $after);
            $this->store->audit($current, $command, $before, $after, $changed);

            return $after->snapshot();
        });
    }

    private function writePartner(AuthorizedActor $actor, PartyCommand $command, ?PartyProfile $before, ?int $parentId): array
    {
        $operator = $actor->operatorId;
        $id = $before->partnerId ?? $command->linkPartnerId;
        $details = $command->details;
        if ($id === null) {
            if ($details === null) {
                throw new InvalidArgumentException('Partner details or a link are required.');
            }
            $this->requireUnique($operator, $command->kind, $parentId, $details->name, $details->taxId);

            return [$this->partners->create($command->kind, $parentId, $details, $actor->userId)->id,
                array_keys(array_filter($details->fields($command->kind), fn ($value) => $value !== null))];
        }

        $owner = $this->store->operatorOf($id);
        if ($owner !== null && $owner !== $operator) {
            throw new PartyConflict;
        }
        $partner = $this->partners->find($id, lock: true);
        if ($partner === null || ! $partner->fits($command->kind, $parentId) || $partner->archived) {
            if ($before !== null && ! $command->active && $details === null) {
                return [$id, []];
            }
            throw new PartyConflict;
        }
        if ($before === null) {
            if ($this->store->hasProfile($operator, $command->kind, $id)) {
                throw new PartyConflict($id);
            }
            $this->requireUnique($operator, $command->kind, $parentId, $partner->fields['name'], $partner->fields['tax_id'], $id, linkedOnly: true);
        }
        if ($details === null) {
            return [$id, []];
        }
        if ($command->expectedPartnerVersion === null || ! hash_equals($partner->version, $command->expectedPartnerVersion)) {
            throw new PartyConflict;
        }
        $changed = array_keys(array_filter($details->fields($command->kind),
            fn ($value, string $field): bool => $value !== ($field === 'tax_id'
                ? PartnerDetails::normalizeTaxId($partner->fields['tax_id'])
                : $partner->fields[$field]),
            ARRAY_FILTER_USE_BOTH));
        if ($changed !== []) {
            if ($command->kind === PartyKind::Supplier &&
                ($this->store->hasProfile($operator, PartyKind::Agency, $id) ||
                    $this->store->hasProfile($operator, PartyKind::Contact, $id))) {
                $this->authorizeSharedPartnerChange($actor);
            }
            $preserveTaxId = $command->kind !== PartyKind::Contact && ! in_array('tax_id', $changed, true);
            $this->requireUnique($operator, $command->kind, $parentId, $details->name, $details->taxId, $id);
            $this->partners->revise($id, $details, $preserveTaxId);
        }

        return [$id, $changed];
    }

    private function authorizeSharedPartnerChange(AuthorizedActor $actor): void
    {
        try {
            $current = $this->access->authorizeAny(['configuration.manage']);
        } catch (AccessDenied) {
            throw new SharedPartnerChangeDenied;
        }
        if ($current != $actor) {
            throw new AccessDenied;
        }
    }

    private function requireUnique(string $operator, PartyKind $kind, ?int $parentId, string $name, ?string $taxId, ?int $except = null, bool $linkedOnly = false): void
    {
        foreach ($this->partners->matching($kind, $parentId, $name, $taxId, $except) as $id) {
            if ($linkedOnly && ! $this->store->hasProfile($operator, $kind, $id)) {
                continue;
            }
            $owner = $this->store->operatorOf($id);
            throw new PartyConflict($owner === null || $owner === $operator ? $id : null);
        }
    }

    private function requireProfile(string $operator, PartyKind $kind, ?string $agencyId, string $id): PartyProfile
    {
        return $this->store->find($operator, $kind, $agencyId, $id) ?? throw new PartyNotFound;
    }

    private function agency(string $operator, ?string $id): ?PartyProfile
    {
        return $id === null ? null : $this->requireProfile($operator, PartyKind::Agency, null, $id);
    }

    private function agencyAvailable(?PartyProfile $agency, bool $lock = false): bool
    {
        if ($agency === null) {
            return true;
        }
        $partner = $this->partners->find($agency->partnerId, $lock);

        return $agency->active && $partner !== null && ! $partner->archived && $partner->fits(PartyKind::Agency, null);
    }

    private function project(PartyProfile $profile, ?Partner $partner, ?PartyProfile $agency, bool $agencyAvailable): array
    {
        if ($partner !== null && ! $partner->fits($profile->kind, $agency?->partnerId)) {
            $partner = null;
        }

        $fields = $partner->fields ?? ['name' => null, 'tax_id' => null, 'email' => null, 'phone' => null];
        if ($profile->kind === PartyKind::Contact) {
            unset($fields['tax_id']);
        }

        return [...$profile->snapshot(), ...$fields,
            'partner_version' => $partner?->version,
            'partner_status'  => $partner === null ? 'unavailable' : ($partner->archived ? 'archived' : 'available'),
            'available'       => $profile->active && $partner !== null && ! $partner->archived && $agencyAvailable,
        ];
    }
}
