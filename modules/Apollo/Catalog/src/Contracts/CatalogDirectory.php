<?php

declare(strict_types=1);

namespace Apollo\Catalog\Contracts;

interface CatalogDirectory
{
    /** @return array{type: string, name: string, active: bool, zone_id: ?string}|null */
    public function placeOn(string $operator, string $placeId, string $date): ?array;

    public function zoneActive(string $operator, string $zoneId): bool;

    /** @param list<string> $ids @return array<string, string> */
    public function placeNames(string $operator, array $ids): array;

    /** @return list<string> Active and inactive places whose name, IATA code or alias contains the text, ignoring case and accents. */
    public function placeIdsMatching(string $operator, string $text): array;

    /** @param list<string> $ids @return array<string, string> */
    public function zoneNames(string $operator, array $ids): array;

    /** @return list<string> */
    public function orderedHubIds(string $operator): array;

    /** @return list<string> */
    public function orderedZoneIds(string $operator): array;
}
