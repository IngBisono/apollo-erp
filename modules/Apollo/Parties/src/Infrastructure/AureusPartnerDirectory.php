<?php

declare(strict_types=1);

namespace Apollo\Parties\Infrastructure;

use Apollo\Parties\Application\PartnerDirectory;
use Apollo\Parties\Domain\Partner;
use Apollo\Parties\Domain\PartnerDetails;
use Apollo\Parties\Domain\PartyKind;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\SoftDeletingScope;
use Illuminate\Database\Query\Builder as QueryBuilder;
use RuntimeException;
use Webkul\Partner\Enums\AccountType;
use Webkul\Partner\Models\Partner as CorePartner;

final readonly class AureusPartnerDirectory implements PartnerDirectory
{
    public function __construct(private ConnectionInterface $database) {}

    /** @return Builder<CorePartner> */
    private function query(): Builder
    {
        $model = new CorePartner;
        if ($model->getConnection() !== $this->database) {
            throw new RuntimeException('Profiles and canonical partners must share one connection.');
        }

        return $model->newQuery();
    }

    public function find(int $id, bool $lock = false): ?Partner
    {
        $query = $this->query()->withoutGlobalScope(SoftDeletingScope::class)->whereKey($id);
        if ($lock) {
            $query->lockForUpdate();
        }
        $row = $query->first();

        return $row === null ? null : $this->project($row);
    }

    public function many(array $ids): array
    {
        $result = [];
        foreach ($this->query()->withoutGlobalScope(SoftDeletingScope::class)->whereKey($ids)->get() as $row) {
            $partner = $this->project($row);
            $result[$partner->id] = $partner;
        }

        return $result;
    }

    public function eligibleIds(PartyKind $kind, ?int $parentId): QueryBuilder
    {
        $query = $this->scopeType($this->query(), $kind, $parentId);
        $query->select('id');

        return $query->toBase();
    }

    public function searchIds(PartyKind $kind, ?int $parentId, string $text): QueryBuilder
    {
        $query = $this->scopeType($this->query()->withoutGlobalScope(SoftDeletingScope::class), $kind, $parentId);
        $query->select('id')->whereRaw('strpos(apollo_parties_normalize(name), apollo_parties_normalize(?)) > 0', [$text]);

        return $query->toBase();
    }

    /** Individuals of every company with their parent, so the caller can pair each one with its own agency. */
    public function searchContacts(string $text): QueryBuilder
    {
        $query = $this->query()->withoutGlobalScope(SoftDeletingScope::class)->where('account_type', AccountType::INDIVIDUAL->value);
        $query->select(['id', 'parent_id'])->whereRaw('strpos(apollo_parties_normalize(name), apollo_parties_normalize(?)) > 0', [$text]);

        return $query->toBase();
    }

    public function listingNames(PartyKind $kind, ?int $parentId): QueryBuilder
    {
        return $this->eligibleIds($kind, $parentId)->selectRaw('apollo_parties_normalize(name) AS normalized_name');
    }

    /** @param Builder<CorePartner> $query
     * @return Builder<CorePartner>
     */
    private function scopeType(Builder $query, PartyKind $kind, ?int $parentId): Builder
    {
        if ($kind === PartyKind::Contact) {
            return $query->where('account_type', AccountType::INDIVIDUAL->value)->where('parent_id', $parentId);
        }

        return $query->where('account_type', AccountType::COMPANY->value);
    }

    public function matching(PartyKind $kind, ?int $parentId, string $name, ?string $taxId, ?int $except = null): array
    {
        $query = $this->scopeType($this->query()->withoutGlobalScope(SoftDeletingScope::class), $kind, $parentId);
        if ($except !== null) {
            $query->whereKeyNot($except);
        }
        $query->where(function (Builder $matches) use ($name, $taxId): void {
            $matches->whereRaw('apollo_parties_normalize(name) = apollo_parties_normalize(?)', [$name]);
            if ($taxId !== null) {
                $matches->orWhereRaw("regexp_replace(upper(tax_id), '[^A-Z0-9]', '', 'g') =
                    regexp_replace(upper(?), '[^A-Z0-9]', '', 'g')", [$taxId]);
            }
        });

        return $query->orderBy('id')->pluck('id')->map(fn ($id): int => (int) $id)->all();
    }

    public function create(PartyKind $kind, ?int $parentId, PartnerDetails $details, int $actorUserId): Partner
    {
        $row = $this->query()->newModelInstance([
            ...$details->fields($kind), 'account_type' => $kind === PartyKind::Contact ? AccountType::INDIVIDUAL : AccountType::COMPANY,
            'parent_id'                                => $parentId, 'creator_id' => $actorUserId,
        ]);
        $this->save($row);

        return $this->project($row);
    }

    public function revise(int $id, PartnerDetails $details, bool $preserveTaxId = false): Partner
    {
        $row = $this->query()->whereKey($id)->firstOrFail();
        $fields = $details->fields($row->getAttribute('account_type') === AccountType::INDIVIDUAL ? PartyKind::Contact : PartyKind::Agency);
        if ($preserveTaxId) {
            unset($fields['tax_id']);
        }
        $row->fill($fields);
        $this->save($row);

        return $this->project($row);
    }

    private function save(CorePartner $row): void
    {
        // Upstream model activity may copy contact fields. The tourism audit records field names and revisions.
        if (! $row->saveQuietly()) {
            throw new RuntimeException('Could not persist the canonical partner.');
        }
    }

    private function project(CorePartner $row): Partner
    {
        $fields = ['name' => $row->getAttribute('name'), 'tax_id' => $row->getAttribute('tax_id'),
            'email'       => $row->getAttribute('email'), 'phone' => $row->getAttribute('phone')];
        $type = (string) $row->getRawOriginal('account_type');
        $parentId = $row->getAttribute('parent_id');
        $version = hash('sha256', json_encode([$row->getKey(), $fields, $row->getRawOriginal('updated_at'),
            $row->trashed(), $parentId, $type], JSON_THROW_ON_ERROR));

        return new Partner((int) $row->getKey(), $type, $parentId === null ? null : (int) $parentId,
            $row->trashed(), $fields, $version);
    }
}
