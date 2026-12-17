<?php

declare(strict_types=1);

namespace Apollo\Parties\Application;

use Apollo\Parties\Domain\PartnerDetails;
use Apollo\Parties\Domain\PartyKind;

final readonly class PartyCommand
{
    /** @param list<string> $services */
    public function __construct(
        public PartyKind $kind,
        public ?string $agencyId,
        public string $id,
        public string $operationId,
        public int $expectedRevision,
        public bool $active,
        public ?string $referencePolicy,
        public array $services,
        public ?int $linkPartnerId,
        public ?PartnerDetails $details,
        public ?string $expectedPartnerVersion,
    ) {}

    public function fingerprint(): string
    {
        return hash('sha256', json_encode([$this->kind->value, $this->agencyId, $this->id,
            $this->expectedRevision, $this->active, $this->referencePolicy, $this->services,
            $this->linkPartnerId, $this->details?->fields($this->kind), $this->expectedPartnerVersion], JSON_THROW_ON_ERROR));
    }
}
