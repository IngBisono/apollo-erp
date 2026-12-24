<?php

declare(strict_types=1);

namespace Apollo\Parties\Contracts;

interface AgencyDirectory
{
    /** @return array{name: ?string, available: bool, reference_policy: string}|null */
    public function agency(string $operator, string $agencyId): ?array;

    public function contactAvailable(string $operator, string $agencyId, string $contactId): bool;

    /** @param list<string> $ids @return array<string, ?string> */
    public function agencyNames(string $operator, array $ids): array;

    /** @param list<string> $ids @return array<string, ?string> */
    public function contactNames(string $operator, string $agencyId, array $ids): array;

    /** @return list<string> Agencies whose visible name contains the text, ignoring case and accents, available or not. */
    public function agencyIdsMatching(string $operator, string $text): array;

    /** @return list<string> Contacts of any agency whose visible name contains the text, ignoring case and accents, available or not. */
    public function contactIdsMatching(string $operator, string $text): array;
}
