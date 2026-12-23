<?php

declare(strict_types=1);

namespace Apollo\Parties\Infrastructure;

use Apollo\Parties\Contracts\AgencyDirectory;
use Apollo\Parties\Domain\PartyKind;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;

final readonly class PostgresAgencyDirectory implements AgencyDirectory
{
    public function __construct(private ConnectionInterface $database, private AureusPartnerDirectory $partners) {}

    public function agency(string $operator, string $agencyId): ?array
    {
        $profile = $this->profiles($operator, PartyKind::Agency)->where('id', $agencyId)->first();
        if ($profile === null) {
            return null;
        }

        $partner = $this->partners->find((int) $profile->partner_id);
        $fits = $partner !== null && $partner->fits(PartyKind::Agency, null);

        return [
            'name'             => $fits ? $partner->fields['name'] : null,
            'available'        => (bool) $profile->active && $fits && ! $partner->archived,
            'reference_policy' => $profile->reference_policy,
        ];
    }

    public function contactAvailable(string $operator, string $agencyId, string $contactId): bool
    {
        $agency = $this->profiles($operator, PartyKind::Agency)->where('id', $agencyId)->where('active', true)->first();
        $contact = $this->profiles($operator, PartyKind::Contact)->where('agency_id', $agencyId)
            ->where('id', $contactId)->where('active', true)->first();
        if ($agency === null || $contact === null) {
            return false;
        }

        $parentId = (int) $agency->partner_id;
        $contactPartnerId = (int) $contact->partner_id;
        $partners = $this->partners->many([$parentId, $contactPartnerId]);
        $company = $partners[$parentId] ?? null;
        $person = $partners[$contactPartnerId] ?? null;

        return $company !== null && ! $company->archived && $company->fits(PartyKind::Agency, null)
            && $person !== null && ! $person->archived && $person->fits(PartyKind::Contact, $parentId);
    }

    public function agencyNames(string $operator, array $ids): array
    {
        return $ids === [] ? [] : $this->names($this->profiles($operator, PartyKind::Agency)->whereIn('id', $ids), PartyKind::Agency, null);
    }

    public function contactNames(string $operator, string $agencyId, array $ids): array
    {
        if ($ids === []) {
            return [];
        }
        $parent = $this->profiles($operator, PartyKind::Agency)->where('id', $agencyId)->value('partner_id');

        return $parent === null ? [] : $this->names(
            $this->profiles($operator, PartyKind::Contact)->where('agency_id', $agencyId)->whereIn('id', $ids),
            PartyKind::Contact,
            (int) $parent,
        );
    }

    public function agencyIdsMatching(string $operator, string $text): array
    {
        return $this->profiles($operator, PartyKind::Agency)
            ->whereIn('partner_id', $this->partners->searchIds(PartyKind::Agency, null, $text))
            ->pluck('id')->all();
    }

    public function contactIdsMatching(string $operator, string $text): array
    {
        // A contact is visible only while its canonical partner still belongs to the agency.
        return $this->database->table('apollo_parties_profiles as contact')
            ->join('apollo_parties_profiles as agency', function ($join): void {
                $join->on('agency.operator_id', '=', 'contact.operator_id')->on('agency.id', '=', 'contact.agency_id');
            })
            ->joinSub($this->partners->searchContacts($text), 'person', function ($join): void {
                $join->on('person.id', '=', 'contact.partner_id')->on('person.parent_id', '=', 'agency.partner_id');
            })
            ->where('contact.operator_id', $operator)
            ->where('contact.kind', PartyKind::Contact->value)
            ->pluck('contact.id')->all();
    }

    /** @return array<string, ?string> */
    private function names(Builder $query, PartyKind $kind, ?int $parentId): array
    {
        $profiles = $query->pluck('partner_id', 'id')->map(fn ($id): int => (int) $id)->all();
        $partners = $this->partners->many(array_values($profiles));

        return array_map(static function (int $id) use ($partners, $kind, $parentId): ?string {
            $partner = $partners[$id] ?? null;

            return $partner !== null && $partner->fits($kind, $parentId) ? $partner->fields['name'] : null;
        }, $profiles);
    }

    private function profiles(string $operator, PartyKind $kind): Builder
    {
        return $this->database->table('apollo_parties_profiles')->where('operator_id', $operator)->where('kind', $kind->value);
    }
}
