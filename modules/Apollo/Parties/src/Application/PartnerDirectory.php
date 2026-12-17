<?php

declare(strict_types=1);

namespace Apollo\Parties\Application;

use Apollo\Parties\Domain\Partner;
use Apollo\Parties\Domain\PartnerDetails;
use Apollo\Parties\Domain\PartyKind;

interface PartnerDirectory
{
    public function find(int $id, bool $lock = false): ?Partner;

    /** @param list<int> $ids
     * @return array<int, Partner>
     */
    public function many(array $ids): array;

    /** @return list<int> */
    public function matching(PartyKind $kind, ?int $parentId, string $name, ?string $taxId, ?int $except = null): array;

    public function create(PartyKind $kind, ?int $parentId, PartnerDetails $details, int $actorUserId): Partner;

    public function revise(int $id, PartnerDetails $details, bool $preserveTaxId = false): Partner;
}
