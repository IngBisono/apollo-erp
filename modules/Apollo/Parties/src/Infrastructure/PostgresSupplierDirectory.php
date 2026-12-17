<?php

declare(strict_types=1);

namespace Apollo\Parties\Infrastructure;

use Apollo\Parties\Application\PartnerDirectory;
use Apollo\Parties\Contracts\SupplierDirectory;
use Apollo\Parties\Domain\PartyKind;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;

final readonly class PostgresSupplierDirectory implements SupplierDirectory
{
    public function __construct(private ConnectionInterface $database, private PartnerDirectory $partners) {}

    public function supplier(string $operator, string $supplierId): ?array
    {
        $profile = $this->profiles($operator)->where('id', $supplierId)->first();
        if ($profile === null) {
            return null;
        }

        $partner = $this->partners->find((int) $profile->partner_id);
        $fits = $partner !== null && $partner->fits(PartyKind::Supplier, null);
        $services = json_decode((string) $profile->services, true, flags: JSON_THROW_ON_ERROR);

        return [
            'name'      => $fits ? $partner->fields['name'] : null,
            'available' => (bool) $profile->active && $fits && ! $partner->archived,
            'services'  => is_array($services) ? array_values(array_map('strval', $services)) : [],
        ];
    }

    public function supplierNames(string $operator, array $ids): array
    {
        if ($ids === []) {
            return [];
        }

        $profiles = $this->profiles($operator)->whereIn('id', $ids)->pluck('partner_id', 'id')->map(fn ($id): int => (int) $id)->all();
        $partners = $this->partners->many(array_values($profiles));

        return array_map(static function (int $id) use ($partners): ?string {
            $partner = $partners[$id] ?? null;

            return $partner !== null && $partner->fits(PartyKind::Supplier, null) ? $partner->fields['name'] : null;
        }, $profiles);
    }

    private function profiles(string $operator): Builder
    {
        return $this->database->table('apollo_parties_profiles')
            ->where('operator_id', $operator)
            ->where('kind', PartyKind::Supplier->value);
    }
}
