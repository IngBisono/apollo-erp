<?php

declare(strict_types=1);

namespace Apollo\Catalog\Infrastructure;

use Apollo\Catalog\Contracts\CatalogDirectory;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\Query\Builder;

final readonly class PostgresCatalogDirectory implements CatalogDirectory
{
    public function __construct(private ConnectionInterface $database) {}

    public function placeOn(string $operator, string $placeId, string $date): ?array
    {
        $zone = $this->database->table('apollo_catalog_place_zones')->where('operator_id', $operator)
            ->where('place_id', $placeId)->whereRaw("daterange(starts_on, ends_on, '[)') @> CAST(? AS date)", [$date])
            ->select('zone_id');

        $place = $this->places($operator)->where('id', $placeId)->select('type', 'name', 'active')
            ->selectSub($zone, 'zone_id')->first();

        return $place === null ? null : [
            'type' => $place->type, 'name' => $place->name, 'active' => (bool) $place->active, 'zone_id' => $place->zone_id,
        ];
    }

    public function zoneActive(string $operator, string $zoneId): bool
    {
        return $this->zones($operator)->where('id', $zoneId)->where('active', true)->exists();
    }

    public function placeNames(string $operator, array $ids): array
    {
        return $ids === [] ? [] : $this->places($operator)->whereIn('id', $ids)->pluck('name', 'id')->all();
    }

    public function placeIdsMatching(string $operator, string $text): array
    {
        return $this->places($operator)->where(function (Builder $matching) use ($text): void {
            $matching->whereRaw('strpos(normalized_name, apollo_catalog_normalize(?)) > 0', [$text])
                ->orWhereRaw('strpos(lower(iata_code), apollo_catalog_normalize(?)) > 0', [$text])
                ->orWhereRaw('EXISTS (SELECT 1 FROM jsonb_array_elements_text(aliases) AS alias(value)
                    WHERE strpos(apollo_catalog_normalize(alias.value), apollo_catalog_normalize(?)) > 0)', [$text]);
        })->pluck('id')->all();
    }

    public function zoneNames(string $operator, array $ids): array
    {
        return $ids === [] ? [] : $this->zones($operator)->whereIn('id', $ids)->pluck('name', 'id')->all();
    }

    public function orderedHubIds(string $operator): array
    {
        return $this->places($operator)->whereIn('type', ['airport', 'seaport'])
            ->orderBy('normalized_name')->orderBy('id')->pluck('id')->all();
    }

    public function orderedZoneIds(string $operator): array
    {
        return $this->zones($operator)->orderBy('normalized_name')->orderBy('id')->pluck('id')->all();
    }

    private function places(string $operator): Builder
    {
        return $this->database->table('apollo_catalog_places')->where('operator_id', $operator);
    }

    private function zones(string $operator): Builder
    {
        return $this->database->table('apollo_catalog_zones')->where('operator_id', $operator);
    }
}
