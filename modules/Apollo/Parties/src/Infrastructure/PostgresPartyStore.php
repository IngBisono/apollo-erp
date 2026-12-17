<?php

declare(strict_types=1);

namespace Apollo\Parties\Infrastructure;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Parties\Application\Parties;
use Apollo\Parties\Application\PartyCommand;
use Apollo\Parties\Application\PartyStore;
use Apollo\Parties\Domain\PartyConflict;
use Apollo\Parties\Domain\PartyKind;
use Apollo\Parties\Domain\PartyProfile;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\PostgresConnection;
use Illuminate\Database\Query\Builder;
use RuntimeException;
use stdClass;

final readonly class PostgresPartyStore implements PartyStore
{
    public function __construct(private ConnectionInterface $database, private AureusPartnerDirectory $partners) {}

    public function atomic(callable $work): array
    {
        if (! $this->database instanceof PostgresConnection) {
            throw new RuntimeException('Party profiles require PostgreSQL.');
        }

        return $this->database->transaction(function () use ($work): array {
            // The canonical directory is shared within one installation database.
            $this->database->select("SELECT pg_advisory_xact_lock(hashtextextended('apollo.parties', 0))");

            return $work();
        });
    }

    private function scope(string $operator, PartyKind $kind, ?string $agencyId): Builder
    {
        return $this->database->table('apollo_parties_profiles')->where('operator_id', $operator)
            ->where('kind', $kind->value)->where('agency_id', $agencyId);
    }

    public function find(string $operator, PartyKind $kind, ?string $agencyId, string $id): ?PartyProfile
    {
        $row = $this->scope($operator, $kind, $agencyId)->where('id', $id)->first();

        return $row === null ? null : $this->hydrate($row);
    }

    public function list(string $operator, PartyKind $kind, ?PartyProfile $agency, bool $agencyAvailable, array $filters, int $page): array
    {
        $query = $this->scope($operator, $kind, $agency?->id);
        if (isset($filters['q'])) {
            $query->whereIn('partner_id', $this->partners->searchIds($kind, $agency?->partnerId, $filters['q']));
        }
        if (isset($filters['reference_policy'])) {
            $query->where('reference_policy', $filters['reference_policy']);
        }
        if (isset($filters['service'])) {
            $query->whereJsonContains('services', [$filters['service']]);
        }
        if (isset($filters['active'])) {
            if (! $agencyAvailable && $filters['active'] === 'true') {
                return [];
            }
            if ($agencyAvailable) {
                $eligible = $this->partners->eligibleIds($kind, $agency?->partnerId);
                if ($filters['active'] === 'true') {
                    $query->where('active', true)->whereIn('partner_id', $eligible);
                } else {
                    $query->where(fn (Builder $inactive) => $inactive->where('active', false)->orWhereNotIn('partner_id', $eligible));
                }
            }
        }

        return $query->leftJoinSub($this->partners->listingNames($kind, $agency?->partnerId), 'canonical_order',
            'apollo_parties_profiles.partner_id', '=', 'canonical_order.id')
            ->orderByRaw('canonical_order.normalized_name ASC NULLS LAST')->orderBy('apollo_parties_profiles.id')
            ->offset(($page - 1) * Parties::PAGE_SIZE)->limit(Parties::PAGE_SIZE + 1)
            ->get(['apollo_parties_profiles.*'])->map($this->hydrate(...))->all();
    }

    private function hydrate(stdClass $row): PartyProfile
    {
        return new PartyProfile(PartyKind::from($row->kind), $row->id, (int) $row->partner_id, $row->agency_id,
            (bool) $row->active, (int) $row->revision, $row->reference_policy, json_decode($row->services, true, flags: JSON_THROW_ON_ERROR));
    }

    public function operatorOf(int $partnerId): ?string
    {
        return $this->database->table('apollo_parties_profiles')->where('partner_id', $partnerId)->value('operator_id');
    }

    public function hasProfile(string $operator, PartyKind $kind, int $partnerId): bool
    {
        return $this->database->table('apollo_parties_profiles')->where('operator_id', $operator)
            ->where('kind', $kind->value)->where('partner_id', $partnerId)->exists();
    }

    public function save(string $operator, PartyProfile $profile): void
    {
        $fields = ['active' => $profile->active, 'revision' => $profile->revision, 'reference_policy' => $profile->referencePolicy,
            'services'      => json_encode($profile->services, JSON_THROW_ON_ERROR)];
        if ($profile->revision === 1) {
            $this->database->table('apollo_parties_profiles')->insert([
                ...$fields, 'operator_id' => $operator, 'id' => $profile->id, 'kind' => $profile->kind->value,
                'partner_id'              => $profile->partnerId, 'agency_id' => $profile->agencyId,
            ]);
        } elseif ($this->scope($operator, $profile->kind, $profile->agencyId)->where('id', $profile->id)
            ->where('revision', $profile->revision - 1)->update($fields) !== 1) {
            throw new PartyConflict;
        }
    }

    private function changes(string $operator): Builder
    {
        return $this->database->table('apollo_parties_changes')->where('operator_id', $operator);
    }

    public function previous(string $operator, string $operationId): ?array
    {
        $row = $this->changes($operator)->where('operation_id', $operationId)->first();

        return $row === null ? null : [...$this->change($row), 'fingerprint' => $row->fingerprint,
            'actor_membership_id'                                            => $row->actor_membership_id];
    }

    private function change(stdClass $row): array
    {
        return [
            'operation_id' => $row->operation_id, 'actor_user_id' => (int) $row->actor_user_id,
            'entity_id'    => $row->entity_id, 'canonical_fields' => json_decode($row->canonical_fields, true, flags: JSON_THROW_ON_ERROR),
            'before'       => $row->before === null ? null : json_decode($row->before, true, flags: JSON_THROW_ON_ERROR),
            'after'        => json_decode($row->after, true, flags: JSON_THROW_ON_ERROR),
            'occurred_at'  => (new \DateTimeImmutable($row->occurred_at))->format('c'),
        ];
    }

    public function history(string $operator, PartyProfile $profile, int $page): array
    {
        $rows = $this->changes($operator)->where('entity_id', $profile->id)->orderByDesc('revision')
            ->offset(($page - 1) * Parties::PAGE_SIZE)->limit(Parties::PAGE_SIZE + 1)->get();

        return ['data' => $rows->take(Parties::PAGE_SIZE)->map($this->change(...))->all(),
            'page'     => $page, 'has_more' => $page < Parties::MAX_PAGE && $rows->count() > Parties::PAGE_SIZE];
    }

    public function audit(AuthorizedActor $actor, PartyCommand $command, ?PartyProfile $before, PartyProfile $after, array $canonicalFields): void
    {
        $this->database->table('apollo_parties_changes')->insert([
            'operator_id'      => $actor->operatorId, 'operation_id' => $command->operationId,
            'actor_user_id'    => $actor->userId, 'actor_membership_id' => $actor->membershipId,
            'entity_id'        => $after->id, 'fingerprint' => $command->fingerprint(),
            'before'           => $before === null ? null : json_encode($before->snapshot(), JSON_THROW_ON_ERROR),
            'after'            => json_encode($after->snapshot(), JSON_THROW_ON_ERROR),
            'canonical_fields' => json_encode($canonicalFields, JSON_THROW_ON_ERROR), 'occurred_at' => gmdate('c'),
        ]);
    }
}
