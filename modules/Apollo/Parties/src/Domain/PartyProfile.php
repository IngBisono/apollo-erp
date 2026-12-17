<?php

declare(strict_types=1);

namespace Apollo\Parties\Domain;

use InvalidArgumentException;

final readonly class PartyProfile
{
    public const POLICIES = ['required', 'optional', 'unused'];

    public const SERVICES = ['excursion', 'transport'];

    /** @param array<array-key, string> $services */
    public function __construct(
        public PartyKind $kind,
        public string $id,
        public int $partnerId,
        public ?string $agencyId,
        public bool $active,
        public int $revision,
        public ?string $referencePolicy,
        public array $services,
    ) {
        if (($kind === PartyKind::Contact) !== ($agencyId !== null) ||
            ($kind === PartyKind::Agency ? ! in_array($referencePolicy, self::POLICIES, true) : $referencePolicy !== null) ||
            ($kind === PartyKind::Supplier ? $services === [] : $services !== []) ||
            ! array_is_list($services) || array_diff($services, self::SERVICES) !== [] ||
            count(array_unique($services)) !== count($services) || $partnerId < 1 || $revision < 1) {
            throw new InvalidArgumentException('Invalid tourism profile.');
        }
    }

    public function snapshot(): array
    {
        return [
            'id' => $this->id, 'partner_id' => $this->partnerId, 'active' => $this->active, 'revision' => $this->revision,
            ...match ($this->kind) {
                PartyKind::Agency   => ['reference_policy' => $this->referencePolicy],
                PartyKind::Contact  => ['agency_id' => $this->agencyId],
                PartyKind::Supplier => ['services' => $this->services],
            },
        ];
    }
}
